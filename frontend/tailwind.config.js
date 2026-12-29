/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Paleta neon escura — a mesma das extensões MoviePy Companion
        bg:       "#07070f",
        bg2:      "#040408",
        card:     "#0f0f1a",
        card2:    "#141424",
        accent:   "#8b5cf6",
        accent2:  "#00bbff",
        cyan:     "#00bbff",
        blue:     "#3b82f6",
        success:  "#00ff88",
        danger:   "#ff3355",
        warn:     "#ffaa00",
        muted:    "#8b8bb0",
        border:   "#1e1e36",
        text:     "#e2e2f0",
      },
      fontFamily: {
        sans: ['Segoe UI', 'ui-sans-serif', 'system-ui', '-apple-system', 'Roboto', 'sans-serif'],
      },
      borderRadius: {
        md:  '0.375rem', // 6px  — chips
        lg:  '0.5rem',   // 8px  — controles
        xl:  '0.625rem', // 10px — cards
        '2xl': '0.75rem', // 12px — modais / preview
      },
      boxShadow: {
        panel:     'inset 0 1px 0 rgba(255,255,255,0.03), 0 10px 30px -16px rgba(0,0,0,0.85)',
        soft:      '0 10px 30px -16px rgba(0,0,0,0.7)',
        glow:      '0 4px 14px rgba(139,92,246,0.30), 0 0 24px -6px rgba(139,92,246,0.50)',
        'glow-sm': '0 0 12px -4px rgba(139,92,246,0.60)',
        'glow-cyan': '0 0 16px -4px rgba(0,187,255,0.60)',
        'glow-green': '0 0 16px -4px rgba(0,255,136,0.55)',
        'glow-red': '0 0 16px -4px rgba(255,51,85,0.55)',
      },
      backgroundImage: {
        'brand-gradient': 'linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%)',
        'brand-gradient-h': 'linear-gradient(90deg, #3b82f6 0%, #8b5cf6 35%, #00bbff 70%, #3b82f6 100%)',
        'accent-soft':    'radial-gradient(1200px 600px at 0% -10%, rgba(139,92,246,0.14), transparent 60%)',
      },
      keyframes: {
        'fade-in':    { '0%': { opacity: 0, transform: 'translateY(4px)' }, '100%': { opacity: 1, transform: 'translateY(0)' } },
        'pulse-dot':  { '0%,100%': { opacity: 1 }, '50%': { opacity: 0.3 } },
        'pulse-glow': {
          '0%,100%': { boxShadow: '0 0 8px rgba(139,92,246,0.25)' },
          '50%':     { boxShadow: '0 0 20px rgba(139,92,246,0.55)' },
        },
        'shimmer':    { '0%': { backgroundPosition: '-200% 0' }, '100%': { backgroundPosition: '200% 0' } },
        'shimmer-bar': { '0%': { backgroundPosition: '-200% center' }, '100%': { backgroundPosition: '200% center' } },
      },
      animation: {
        'fade-in':   'fade-in 0.25s ease-out both',
        'pulse-dot': 'pulse-dot 1.5s ease-in-out infinite',
        'pulse-glow': 'pulse-glow 2s ease-in-out infinite',
        'shimmer':   'shimmer 2.5s linear infinite',
      },
    },
  },
  plugins: [],
}
