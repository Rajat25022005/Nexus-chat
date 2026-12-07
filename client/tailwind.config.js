/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "sans-serif",
        ],
        mono: [
          "JetBrains Mono",
          "ui-monospace",
          "SFMono-Regular",
          "monospace",
        ],
      },
      colors: {
        nexus: {
          bg: "rgb(var(--nexus-bg) / <alpha-value>)",
          card: "rgb(var(--nexus-card) / <alpha-value>)",
          surface: "rgb(var(--nexus-surface) / <alpha-value>)",
          text: "rgb(var(--nexus-text) / <alpha-value>)",
          muted: "rgb(var(--nexus-muted) / <alpha-value>)",
          border: "rgb(var(--nexus-border) / <alpha-value>)",
          "border-subtle": "rgb(var(--nexus-border-subtle) / <alpha-value>)",
          primary: "rgb(var(--nexus-primary) / <alpha-value>)",
          "primary-light": "rgb(var(--nexus-primary-light) / <alpha-value>)",
          accent: "rgb(var(--nexus-accent) / <alpha-value>)",
          success: "rgb(var(--nexus-success) / <alpha-value>)",
          warning: "rgb(var(--nexus-warning) / <alpha-value>)",
          danger: "rgb(var(--nexus-danger) / <alpha-value>)",
          input: "rgb(var(--nexus-input) / <alpha-value>)",
          hover: "rgb(var(--nexus-hover) / <alpha-value>)",
          sidebar: "rgb(var(--nexus-sidebar) / <alpha-value>)",
          header: "rgb(var(--nexus-header) / <alpha-value>)",
        },
      },
      boxShadow: {
        popover:
          "0 4px 16px rgb(var(--nexus-shadow) / 0.12), 0 1px 2px rgb(var(--nexus-shadow) / 0.08)",
        modal: "0 24px 64px rgb(var(--nexus-shadow) / 0.24)",
      },
      animation: {
        fadeIn: "fadeIn 0.2s ease-out forwards",
        slideDown: "slideDown 0.2s ease-out forwards",
        scaleIn: "scaleIn 0.2s ease-out forwards",
        bounce: "bounce 0.6s ease-in-out infinite",
      },
      keyframes: {
        fadeIn: {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        slideDown: {
          "0%": { opacity: "0", transform: "translateY(-8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        scaleIn: {
          "0%": { opacity: "0", transform: "scale(0.95)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        bounce: {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-6px)" },
        },
      },
      borderWidth: {
        3: "3px",
      },
    },
  },
  plugins: [],
}
