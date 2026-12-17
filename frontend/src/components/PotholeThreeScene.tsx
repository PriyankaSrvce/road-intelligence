import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RotateCcw, Grid as GridIcon } from 'lucide-react'
import { cx } from '../lib/utils'

interface PointCloudPoint {
  x: number
  y: number
  z: number
  in_mask: number
}

interface PotholeThreeSceneProps {
  xCoords: number[]
  yCoords: number[]
  zGrid: number[][]
  maskGrid?: boolean[][]
  pointCloud?: PointCloudPoint[]
  maxDepth: number
  xyUnit?: 'px' | 'cm'
  zUnit?: 'rel' | 'cm'
  isExperimental?: boolean
}

type ViewMode = 'both' | 'mesh' | 'points'

function depthToColor(ratio: number, inMask: boolean): THREE.Color {
  if (!inMask && ratio <= 0.02) {
    return new THREE.Color('#64748B')
  }
  const r = Math.min(Math.max(ratio, 0), 1)
  if (r <= 0.02) {
    return new THREE.Color('#475569')
  }
  if (r < 0.45) {
    const t = r / 0.45
    return new THREE.Color('#38BDF8').lerp(new THREE.Color('#F59E0B'), t)
  }
  const t = (r - 0.45) / 0.55
  return new THREE.Color('#F59E0B').lerp(new THREE.Color('#DC2626'), t)
}

export default function PotholeThreeScene({
  xCoords,
  yCoords,
  zGrid,
  maskGrid,
  pointCloud,
  maxDepth,
  xyUnit = 'px',
  zUnit = 'rel',
  isExperimental = true,
}: PotholeThreeSceneProps) {
  const mountRef = useRef<HTMLDivElement>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)
  const meshRef = useRef<THREE.Mesh | null>(null)
  const wireRef = useRef<THREE.Mesh | null>(null)
  const pointsRef = useRef<THREE.Points | null>(null)
  const gridHelperRef = useRef<THREE.GridHelper | null>(null)

  const [showWireframe, setShowWireframe] = useState(true)
  const [viewMode, setViewMode] = useState<ViewMode>('both')

  const spanX = xCoords.length ? Math.abs(xCoords[xCoords.length - 1] - xCoords[0]) : 100
  const spanY = yCoords.length ? Math.abs(yCoords[yCoords.length - 1] - yCoords[0]) : 80
  const maxSpan = Math.max(spanX, spanY, 20)

  // Scale depth visually so relative depth (e.g. 0.02..0.15) is clearly inspectable in 3D space
  const safeMaxDepth = maxDepth > 0 ? maxDepth : 0.05
  const visualDepthTarget = maxSpan * 0.26
  const zVisualScale = visualDepthTarget / safeMaxDepth

  const setCameraPreset = (preset: 'iso' | 'top' | 'side') => {
    const cam = cameraRef.current
    const ctrl = controlsRef.current
    if (!cam || !ctrl) return
    const dist = maxSpan * 1.25
    ctrl.target.set(0, -visualDepthTarget * 0.25, 0)
    if (preset === 'iso') {
      cam.position.set(dist * 0.72, dist * 0.62, dist * 0.78)
    } else if (preset === 'top') {
      cam.position.set(0, dist * 1.35, 0.01)
    } else {
      cam.position.set(0, visualDepthTarget * 0.35, dist * 1.15)
    }
    ctrl.update()
  }

  useEffect(() => {
    const container = mountRef.current
    if (!container) return

    const width = container.clientWidth || 560
    const height = container.clientHeight || 340

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#0F172A')

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.5, 4000)
    camera.position.set(80, 65, 85)
    cameraRef.current = camera

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(width, height)
    container.innerHTML = ''
    container.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.minDistance = 8
    controls.maxDistance = 1500
    controlsRef.current = controls

    const ambient = new THREE.AmbientLight(0xffffff, 0.88)
    scene.add(ambient)
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.1)
    dirLight.position.set(80, 140, 60)
    scene.add(dirLight)
    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.45)
    fillLight.position.set(-80, 60, -70)
    scene.add(fillLight)

    const grid = new THREE.GridHelper(300, 20, 0x334155, 0x1e293b)
    grid.position.y = -0.05
    scene.add(grid)
    gridHelperRef.current = grid

    const geom = new THREE.BufferGeometry()
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.06,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
    })
    const mesh = new THREE.Mesh(geom, mat)
    scene.add(mesh)
    meshRef.current = mesh

    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xe2e8f0,
      wireframe: true,
      transparent: true,
      opacity: 0.14,
    })
    const wire = new THREE.Mesh(geom, wireMat)
    wire.position.y = 0.05
    scene.add(wire)
    wireRef.current = wire

    const ptGeom = new THREE.BufferGeometry()
    const ptMat = new THREE.PointsMaterial({
      size: 2.8,
      vertexColors: true,
      sizeAttenuation: true,
    })
    const points = new THREE.Points(ptGeom, ptMat)
    points.position.y = 0.15
    scene.add(points)
    pointsRef.current = points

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
      ptGeom.dispose()
      ptMat.dispose()
      renderer.dispose()
      cameraRef.current = null
      controlsRef.current = null
      meshRef.current = null
      wireRef.current = null
      pointsRef.current = null
      gridHelperRef.current = null
    }
  }, [])

  useEffect(() => {
    const mesh = meshRef.current
    const wire = wireRef.current
    const points = pointsRef.current
    const grid = gridHelperRef.current
    if (!mesh || !xCoords.length || !yCoords.length || !zGrid.length) return

    const nx = xCoords.length
    const ny = yCoords.length
    const positions: number[] = []
    const colors: number[] = []
    const indices: number[] = []

    for (let iy = 0; iy < ny; iy++) {
      const y = yCoords[iy]
      const row = zGrid[iy] || []
      const maskRow = maskGrid?.[iy]
      for (let ix = 0; ix < nx; ix++) {
        const x = xCoords[ix]
        const d = row[ix] ?? 0
        const inMask = maskRow ? Boolean(maskRow[ix]) : d > 0
        positions.push(x, -d * zVisualScale, y)
        const c = depthToColor(d / safeMaxDepth, inMask)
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

    if (points) {
      const ptPos: number[] = []
      const ptCol: number[] = []
      const srcPoints =
        pointCloud && pointCloud.length > 0
          ? pointCloud
          : xCoords.flatMap((x, ix) =>
              yCoords.map((y, iy) => ({
                x,
                y,
                z: zGrid[iy]?.[ix] ?? 0,
                in_mask: maskGrid?.[iy]?.[ix] ? 1 : 0,
              }))
            )

      for (const pt of srcPoints) {
        ptPos.push(pt.x, -pt.z * zVisualScale, pt.y)
        const c = depthToColor(pt.z / safeMaxDepth, pt.in_mask > 0.5)
        ptCol.push(c.r, c.g, c.b)
      }

      const ptGeom = new THREE.BufferGeometry()
      ptGeom.setAttribute('position', new THREE.Float32BufferAttribute(ptPos, 3))
      ptGeom.setAttribute('color', new THREE.Float32BufferAttribute(ptCol, 3))
      const oldPtGeom = points.geometry
      points.geometry = ptGeom
      oldPtGeom.dispose()
      const mat = points.material as THREE.PointsMaterial
      mat.size = Math.max(1.4, maxSpan * 0.018)
    }

    if (grid) {
      const s = Math.max(1, (maxSpan * 1.4) / 300)
      grid.scale.set(s, 1, s)
    }
  }, [xCoords, yCoords, zGrid, maskGrid, pointCloud, safeMaxDepth, zVisualScale, maxSpan])

  useEffect(() => {
    if (meshRef.current) {
      meshRef.current.visible = viewMode === 'mesh' || viewMode === 'both'
    }
    if (wireRef.current) {
      wireRef.current.visible = showWireframe && (viewMode === 'mesh' || viewMode === 'both')
    }
    if (pointsRef.current) {
      pointsRef.current.visible = viewMode === 'points' || viewMode === 'both'
    }
  }, [showWireframe, viewMode])

  useEffect(() => {
    setCameraPreset('iso')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.round(maxSpan)])

  return (
    <div className="flex flex-col border border-[#E2E8F0] rounded-lg overflow-hidden bg-slate-950">
      <div className="px-3 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[#172B4D]">Reconstructed 3D Surface & Point Cloud</span>
          <span
            className={cx(
              'font-mono text-[10px] px-1.5 py-0.5 rounded border font-semibold',
              isExperimental
                ? 'bg-amber-50 border-amber-200 text-[#92400E]'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            )}
          >
            {isExperimental ? 'EXPERIMENTAL RELATIVE' : 'CALIBRATED METRIC'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded border border-[#E2E8F0] bg-white overflow-hidden">
            {(['both', 'mesh', 'points'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={cx(
                  'px-2 py-1 text-[11px] font-medium capitalize',
                  viewMode === mode
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#64748B] hover:bg-slate-50'
                )}
              >
                {mode === 'both' ? 'Mesh + Points' : mode === 'mesh' ? 'Mesh' : 'Point Cloud'}
              </button>
            ))}
          </div>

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
          >
            <GridIcon className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setCameraPreset('iso')}
            className="p-1.5 rounded bg-white border border-[#E2E8F0] hover:bg-blue-50 text-[#64748B]"
            title="Reset 3D camera"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div ref={mountRef} className="w-full h-[360px]" />

      <div className="px-3 py-1.5 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300 font-mono">
        <span>Drag: Orbit • Scroll: Zoom • Right-drag: Pan</span>
        <span>
          XY: {xyUnit} • Depth: {zUnit === 'cm' ? 'cm (calibrated)' : 'relative disparity (visually scaled)'}
        </span>
      </div>
    </div>
  )
}
