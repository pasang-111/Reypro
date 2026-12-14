import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        stone: { 50: "#fdf8f9", 100: "#f8edf0", 200: "#eedce2", 300: "#dfc2cc", 400: "#ab8fa2", 500: "#80647a", 600: "#66485f", 700: "#523349", 800: "#44233c", 900: "#35182f", 950: "#230d1f" },
        brand: {
          primary: "var(--brand-primary)",
          secondary: "var(--brand-secondary)",
          accent: "var(--brand-accent)",
        },
        rc: {
          bg: "var(--rc-bg)",
          "bg-elevated": "var(--rc-bg-elevated)",
          surface: "var(--rc-surface)",
          "surface-2": "var(--rc-surface-2)",
          charcoal: "var(--rc-charcoal)",
          text: "var(--rc-text)",
          muted: "var(--rc-muted)",
          border: "var(--rc-border)",
          gold: "var(--rc-gold)",
          "gold-soft": "var(--rc-gold-soft)",
        },
      },
      borderRadius: {
        rc: "var(--radius)",
        "rc-sm": "var(--radius-sm)",
        "rc-lg": "var(--radius-lg)",
        "rc-xl": "var(--radius-xl)",
      },
      boxShadow: {
        "rc-sm": "var(--shadow-sm)",
        "rc-md": "var(--shadow-md)",
        "rc-lg": "var(--shadow-lg)",
        "rc-gold": "var(--shadow-gold)",
        "rc-gold-lg": "var(--shadow-gold-lg)",
      },
      fontFamily: {
        display: ['Fraunces', 'ui-serif', 'Georgia', 'Cambria', '"Times New Roman"', 'Times', 'serif'],
      },
      backgroundImage: {
        "gold-radial":
          "radial-gradient(ellipse at top left, rgba(201,162,39,0.14), transparent 55%)",
      },
      transitionTimingFunction: {
        "out-expo": "cubic-bezier(0.16, 1, 0.3, 1)",
        spring: "cubic-bezier(0.34, 1.56, 0.64, 1)",
      },
    },
  },
  plugins: [],
};
export default config;
