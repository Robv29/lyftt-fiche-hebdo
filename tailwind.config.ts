import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          DEFAULT: "#172033",
          soft: "#667085",
          faint: "#667085",
        },
        line: "#e3e8ef",
        surface: "#ffffff",
        canvas: "#f3f6fa",
        accent: {
          DEFAULT: "#1176d3",
          contrast: "#ffffff",
        },
        state: {
          pending: "#667085",
          approved: "#16a36a",
          changes: "#e5484d",
          progress: "#b76200",
          /*
           * Les mêmes couleurs, assombries pour **porter du texte**.
           *
           * Les trois ci-dessus sont faites pour des aplats : une barre, une
           * pastille, une bordure. En texte sur blanc, le vert tombe à 2,8:1 et
           * le rouge à 3,9:1, bien sous les 4,5:1 qu'un petit caractère réclame
           * — c'est exactement ce que le propriétaire a signalé en disant que
           * les mesures de la semaine n'étaient pas assez lisibles. Ces
           * variantes tiennent 5,3:1 et restent la même couleur à l'œil.
           */
          "approved-ink": "#0e7a4f",
          "changes-ink": "#cc2a30",
          "progress-ink": "#a35800",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
      },
      maxWidth: {
        readable: "44rem",
      },
    },
  },
  plugins: [],
} satisfies Config;
