import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#070D1F',
          900: '#0F172A',
          800: '#1E293B',
        },
        brand: {
          violet: '#6D28D9',
          cyan: '#0891B2',
        },
      },
    },
  },
  plugins: [],
};

export default config;
