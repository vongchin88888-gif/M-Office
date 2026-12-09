import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./src/**/*.{ts,tsx}', '../../packages/ui/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          primary: '#0057B8',
          navy: '#10233F',
          accent: '#0EA5E9',
          surface: '#F1F5F9',
        },
      },
      fontFamily: {
        sans: ['var(--font-noto-lao)', 'Noto Sans Lao', 'Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

export default config;
