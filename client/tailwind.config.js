/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{vue,js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        'flashscore-dark': '#1a1e23',
        'flashscore-darker': '#22272e',
        'flashscore-accent': '#f39c12',
        'live-green': '#00e676',
        'live-red': '#ff1744',
      },
    },
  },
  plugins: [],
};
