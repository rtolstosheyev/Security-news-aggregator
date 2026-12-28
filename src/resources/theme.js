try {
    const saved = localStorage.getItem("feed-theme");
    document.documentElement.classList.toggle(
        "dark",
        saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches,
    );
} catch {
    document.documentElement.classList.toggle("dark", matchMedia("(prefers-color-scheme: dark)").matches);
}
