export async function browserScript() {
    return new Bun.Transpiler({ loader: "ts", target: "browser" }).transform(
        await Bun.file("src/resources/script.ts").text(),
    );
}
