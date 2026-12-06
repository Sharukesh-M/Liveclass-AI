import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          blush: '#FFF0F5',
          teaRose: '#F4C2C2',
          roseGold: '#B76E79',
          radicalRed: '#FF355E',
          beige: '#C8AD7F',
        },
        surface: {
          white: '#FFFFFF',
          warm: '#FDFBFC',
          blush: '#FFF0F5',
          subtle: '#FAF4F6',
        },
        ink: {
          primary: '#1E232F',
          secondary: '#525866',
          muted: '#7E8494',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['Manrope', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 3px rgba(30, 35, 47, 0.04), 0 6px 20px rgba(183, 110, 121, 0.05)',
        elevated: '0 8px 30px rgba(30, 35, 47, 0.08), 0 2px 8px rgba(183, 110, 121, 0.06)',
      },
      borderRadius: {
        xl: '14px',
        '2xl': '18px',
      },
    },
  },
  plugins: [],
};

export default config;
