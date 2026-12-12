import { readdirSync, readFileSync } from "node:fs"
import assert from "node:assert/strict"
import ts from "typescript"

const read = (file) => readFileSync(file, "utf8")
const keys = new Set()
const languages = readdirSync("locales", { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
for (const lang of ["ru", "en", "zh-CN"])
  assert.ok(languages.includes(lang), "missing " + lang)
const files = readdirSync("locales/ru").sort()
const args = (value) => (value.match(/%\{\w+\}/g) ?? []).sort()
for (const lang of languages) {
  assert.deepEqual(readdirSync("locales/" + lang).sort(), files, lang)
  for (const file of files) {
    const original = JSON.parse(read("locales/ru/" + file))
    const catalog = JSON.parse(read("locales/" + lang + "/" + file))
    assert.deepEqual(
      Object.keys(catalog).sort(),
      Object.keys(original).sort(),
      lang + "/" + file
    )
    for (const [name, value] of Object.entries(catalog)) {
      const key = file.slice(0, -5) + ":" + name
      keys.add(key)
      assert.ok(typeof value === "string" && value.trim(), lang + "/" + key)
      assert.deepEqual(args(value), args(original[name]), lang + "/" + key)
    }
  }
}
for (const file of readdirSync("src", { recursive: true }).filter((f) =>
  /\.tsx?$/.test(f)
)) {
  const source = ts.createSourceFile(
    file,
    read("src/" + file),
    ts.ScriptTarget.Latest,
    true
  )
  function check(node) {
    if (
      ts.isJsxText(node) ||
      ts.isStringLiteral(node) ||
      ts.isTemplateLiteralToken(node)
    ) {
      // Legacy preset identifiers, the currency symbol and language names are data.
      if (
        file !== "lib/data-text.ts" &&
        file !== "i18n/index.ts" &&
        !(file === "lib/currency.ts" && node.text === "с") &&
        /[а-яА-ЯёЁ]/.test(node.text)
      ) {
        const line =
          source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
        assert.fail(
          file +
            ":" +
            line +
            " hard-coded Russian text: " +
            node.text.slice(0, 60)
        )
      }
      if (file === "i18n/errors.ts" && node.text.startsWith("AUTH_")) {
        assert.ok(keys.has("errors:" + node.text), "missing error " + node.text)
      }
    }
    if (
      ts.isCallExpression(node) &&
      ["tr", "translate"].includes(node.expression.getText(source)) &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const key = node.arguments[0].text
      assert.ok(
        keys.has(key) || keys.has(key + "_other"),
        file + " missing " + key
      )
    }
    ts.forEachChild(node, check)
  }
  check(source)
}
console.log(languages.join(", "), keys.size, "keys checked")
