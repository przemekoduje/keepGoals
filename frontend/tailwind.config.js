/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        ws: {
          primary: '#005BBF',
          'on-primary': '#FFFFFF',
          'primary-container': '#E8F0FE',
          'on-primary-container': '#003A75',
          secondary: '#475E8C',
          'secondary-container': '#EDF0FF',
          'on-secondary-container': '#1D3562',
          error: '#BA1A1A',
          'error-container': '#FCE8E6',
          'on-error-container': '#8C1D18',
          success: '#137333',
          'success-container': '#E6F4EA',
          'on-success-container': '#0D652D',
          warning: '#B06000',
          'warning-container': '#FEF7E0',
          'on-warning-container': '#7A4100',
          surface: '#F4F6FA',
          'surface-lowest': '#FFFFFF',
          'surface-low': '#F8F9FD',
          'surface-container': '#ECEDF7',
          'surface-high': '#E4E7F2',
          'on-surface': '#191C23',
          'on-surface-variant': '#44474F',
          outline: '#747780',
          'outline-variant': '#DADCE0',
        },
        palette: {
          blackForest: '#143109',
          drySage: '#AAAE7F',
          beige: '#D0D6B3',
          brightSnow: '#F7F7F7',
          platinum: '#EFEFEF',
        },
        pastel: {
          bg: {
            light: "#F7F7F7",
            dark: "#143109",
          },
          green: {
            light: "#D0D6B3",
            dark: "#143109",
          },
          sage: {
            light: "#AAAE7F",
            dark: "#143109",
          }
        }
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'sans-serif'],
        headline: ['"Red Hat Display"', 'Inter', 'sans-serif'],
        body: ['"Commissioner"', 'Inter', 'sans-serif'],
        wsmono: ['"Source Code Pro"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      }
    },
  },
  plugins: [],
}
