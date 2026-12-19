try { document.documentElement.dataset.theme = localStorage.getItem("pantry.theme") === "dark" ? "dark" : "light" } catch {}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js")
