import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Every color is a CSS variable (RGB channels) set per theme in globals.css,
      // so opacity modifiers like bg-bg/95 keep working in both themes.
      colors: {
        bg: "rgb(var(--c-bg) / <alpha-value>)",
        surface: "rgb(var(--c-surface) / <alpha-value>)",
        surfaceRaised: "rgb(var(--c-surface-raised) / <alpha-value>)",
        border: "rgb(var(--c-border) / <alpha-value>)",
        text: {
          primary: "rgb(var(--c-text-primary) / <alpha-value>)",
          secondary: "rgb(var(--c-text-secondary) / <alpha-value>)",
          dim: "rgb(var(--c-text-dim) / <alpha-value>)",
        },
        signal: "rgb(var(--c-signal) / <alpha-value>)",
        running: "rgb(var(--c-running) / <alpha-value>)",
        stopped: "rgb(var(--c-stopped) / <alpha-value>)",
        pending: "rgb(var(--c-pending) / <alpha-value>)",
        error: "rgb(var(--c-error) / <alpha-value>)",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
      borderRadius: {
        sm: "3px",
        DEFAULT: "4px",
      },
    },
  },
  plugins: [],
};

export default config;
