import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RotateCcw, Grid as GridIcon } from 'lucide-react'
import { cx } from '../lib/utils'

interface PotholeThreeSceneProps {
  xCoordsCm: number[]
  yCoordsCm: number[]
  depthGridCm: number[][]
  maxDepthCm: number
}

function depthToColor(ratio: number): THREE.Color {
  // 0 = asphalt slate (#475569), 0.45 = amber (#F59E0B), 1.0 = deep cavity red (#DC2626)
  const r = Math.min(Math.max(ratio, 0), 1)
  if (r <= 0.01) {
    return new THREE.Color('#64748B')
  }
  if (r < 0.5) {
    const t = r / 0.5
    return new THREE.Color('#475569').lerp(new THREE.Color('#F59E0B'), t)
  }
  const t = (r - 0.5) / 0.5
  return new THREE.Color('#F59E0B').lerp(new THREE.Color('#DC2626'), t)
}

export default function PotholeThreeScene({
  xCoordsCm,
  yCoordsCm,
  depthGridCm,
  maxDepthCm,
}: PotholeThreeSceneProps) {
  const mountRef = useRef<HTMLDivElement>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)
  const meshRef = useRef<THREE.Mesh | null>(null)
  const wireRef = useRef<THREE.Mesh | null>(null)

  const [showWireframe, setShowWireframe] = useState(true)

  const maxSpan = Math.max(
    xCoordsCm.length ? Math.abs(xCoordsCm[xCoordsCm.length - 1] - xCoordsCm[0]) : 60,
    yCoordsCm.length ? Math.abs(yCoordsCm[yCoordsCm.length - 1] - yCoordsCm[0]) : 45,
    30
  )

  const setCameraPreset = (preset: 'iso' | 'top' | 'side') => {
    const cam = cameraRef.current
    const ctrl = controlsRef.current
    if (!cam || !ctrl) return
    const dist = maxSpan * 1.15
    ctrl.target.set(0, -maxDepthCm * 0.25, 0)
    if (preset === 'iso') {
      cam.position.set(dist * 0.72, dist * 0.62, dist * 0.78)
    } else if (preset === 'top') {
      cam.position.set(0, dist * 1.25, 0.01)
    } else {
      cam.position.set(0, maxDepthCm * 0.4, dist * 1.1)
    }
    ctrl.update()
  }

  // Initialize Three.js scene once
  useEffect(() => {
    const container = mountRef.current
    if (!container) return

    const width = container.clientWidth || 560
    const height = container.clientHeight || 340

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#0F172A')

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.5, 2000)
    camera.position.set(65, 55, 70)
    cameraRef.current = camera

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(width, height)
    container.innerHTML = ''
    container.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.minDistance = 15
    controls.maxDistance = 450
    controlsRef.current = controls

    const ambient = new THREE.AmbientLight(0xffffff, 0.85)
    scene.add(ambient)
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.1)
    dirLight.position.set(60, 110, 50)
    scene.add(dirLight)
    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.45)
    fillLight.position.set(-70, 50, -60)
    scene.add(fillLight)

    const grid = new THREE.GridHelper(220, 22, 0x334155, 0x1e293b)
    grid.position.y = -0.05
    scene.add(grid)

    const geom = new THREE.BufferGeometry()
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.08,
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(geom, mat)
    scene.add(mesh)
    meshRef.current = mesh

    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xe2e8f0,
      wireframe: true,
      transparent: true,
      opacity: 0.16,
    })
    const wire = new THREE.Mesh(geom, wireMat)
    wire.position.y = 0.05
    scene.add(wire)
    wireRef.current = wire

    const handleResize = () => {
      if (!container) return
      const w = container.clientWidth || 560
      const h = container.clientHeight || 340
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }

    const observer = new ResizeObserver(handleResize)
    observer.observe(container)

    let rafId = 0
    const animate = () => {
      rafId = requestAnimationFrame(animate)
      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    return () => {
      cancelAnimationFrame(rafId)
      observer.disconnect()
      controls.dispose()
      geom.dispose()
      mat.dispose()
      wireMat.dispose()
      renderer.dispose()
      cameraRef.current = null
      controlsRef.current = null
      meshRef.current = null
      wireRef.current = null
    }
  }, [])

  // Update mesh geometry & vertex colors whenever simulated grid changes
  useEffect(() => {
    const mesh = meshRef.current
    const wire = wireRef.current
    if (!mesh || !xCoordsCm.length || !yCoordsCm.length || !depthGridCm.length) return

    const nx = xCoordsCm.length
    const ny = yCoordsCm.length
    const positions: number[] = []
    const colors: number[] = []
    const indices: number[] = []

    const safeMax = maxDepthCm > 0 ? maxDepthCm : 1

    for (let iy = 0; iy < ny; iy++) {
      const y = yCoordsCm[iy]
      const row = depthGridCm[iy] || []
      for (let ix = 0; ix < nx; ix++) {
        const x = xCoordsCm[ix]
        const d = row[ix] ?? 0
        positions.push(x, -d, y)
        const c = depthToColor(d / safeMax)
        colors.push(c.r, c.g, c.b)
      }
    }

    for (let iy = 0; iy < ny - 1; iy++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const a = iy * nx + ix
        const b = a + 1
        const c = (iy + 1) * nx + ix
        const d = c + 1
        indices.push(a, c, b)
        indices.push(b, c, d)
      }
    }

    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    geom.setIndex(indices)
    geom.computeVertexNormals()

    const oldGeom = mesh.geometry
    mesh.geometry = geom
    if (wire) wire.geometry = geom
    oldGeom.dispose()
  }, [xCoordsCm, yCoordsCm, depthGridCm, maxDepthCm])

  useEffect(() => {
    if (wireRef.current) {
      wireRef.current.visible = showWireframe
    }
  }, [showWireframe])

  useEffect(() => {
    setCameraPreset('iso')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.round(maxSpan)])

  return (
    <div className="flex flex-col border border-[#E2E8F0] rounded-lg overflow-hidden bg-slate-950">
      <div className="px-3 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[#172B4D]">Interactive 3D Mesh (Three.js)</span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[#92400E] font-semibold">
            SIMULATED
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCameraPreset('iso')}
            className="px-2 py-1 rounded bg-white border border-[#E2E8F0] hover:bg-blue-50 text-[11px] font-medium text-[#172B4D]"
          >
            Isometric
          </button>
          <button
            type="button"
            onClick={() => setCameraPreset('top')}
            className="px-2 py-1 rounded bg-white border border-[#E2E8F0] hover:bg-blue-50 text-[11px] font-medium text-[#172B4D]"
          >
            Top
          </button>
          <button
            type="button"
            onClick={() => setCameraPreset('side')}
            className="px-2 py-1 rounded bg-white border border-[#E2E8F0] hover:bg-blue-50 text-[11px] font-medium text-[#172B4D]"
          >
            Profile
          </button>
          <button
            type="button"
            onClick={() => setShowWireframe((v) => !v)}
            className={cx(
              'p-1.5 rounded border text-xs',
              showWireframe
                ? 'bg-blue-50 border-[#2563EB] text-[#2563EB]'
                : 'bg-white border-[#E2E8F0] text-[#64748B]'
            )}
            title="Toggle mesh wireframe"
            aria-label="Toggle mesh wireframe"
          >
            <GridIcon className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setCameraPreset('iso')}
            className="p-1.5 rounded bg-white border border-[#E2E8F0] text-[#434655] hover:text-[#2563EB]"
            title="Reset 3D camera"
            aria-label="Reset 3D camera"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="relative w-full h-[330px]">
        <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
        <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-slate-900/80 text-slate-200 font-mono text-[10px] pointer-events-none">
          Drag to orbit • Scroll to zoom • Right-drag to pan
        </div>
      </div>
    </div>
  )
}
