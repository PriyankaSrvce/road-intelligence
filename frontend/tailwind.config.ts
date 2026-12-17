import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          navy: '#172B4D',
          slate: '#64748B',
          blue: '#2563EB',
          primary: '#004AC6',
          cyan: '#0891B2',
          amber: '#D97706',
          red: '#DC2626',
          green: '#16A34A',
          border: '#E2E8F0',
          canvas: '#F5F7FA',
        },
        surface: {
          DEFAULT: '#F9F9FF',
          lowest: '#FFFFFF',
          low: '#F1F3FF',
          container: '#E8EDFF',
          high: '#E0E8FF',
          highest: '#D7E2FF',
        },
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  plugins: [],
} satisfies Config
