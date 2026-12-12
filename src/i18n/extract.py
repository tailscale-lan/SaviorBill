"""收集后端里用户能看到的字符串：API 错误的 ``detail``、校验器消息、
含西里尔字母的文本（日志、文档字符串和 OpenAPI 描述除外）。f-string
转换成带 ``{0}``、``{1}`` 的模板。

    python -m i18n.extract                          # 检查所有语言的目录，有缺失时返回 1
    python -m i18n.extract --locale en --missing    # 输出某种语言缺失的键（JSON）
"""

from __future__ import annotations

import ast
import json
import re
import sys
from pathlib import Path

from i18n.catalog import LOCALES_DIR

SRC = Path(__file__).resolve().parent.parent
CYRILLIC = re.compile("[Ѐ-ӿ]")
LATIN_WORD = re.compile(r"[A-Za-z]{2,}")
SKIP_DIRS = {"i18n", "__pycache__", "plugins", "telemetry", "bootstrap"}
ERROR_CALLS = {"HTTPException", "ValueError", "PermissionError"}
LOG_METHODS = {"debug", "info", "warning", "warn", "error", "exception", "critical", "log"}
DOC_KWARGS = {"description", "summary", "title", "examples", "example", "deprecated", "help", "pattern"}


def _template(node: ast.AST) -> str | None:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        out, n = [], 0
        for part in node.values:
            if isinstance(part, ast.Constant):
                out.append(str(part.value))
            else:
                out.append("{%d}" % n)
                n += 1
        return "".join(out)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left, right = _template(node.left), _template(node.right)
        if left is not None and right is not None:
            return left + right
    return None


def _call_name(node: ast.Call) -> str | None:
    f = node.func
    if isinstance(f, ast.Name):
        return f.id
    if isinstance(f, ast.Attribute):
        return f.attr
    return None


class _Collector(ast.NodeVisitor):
    def __init__(self, rel: str, out: dict[str, str]) -> None:
        self.rel = rel
        self.out = out
        self.skip: set[int] = set()

    def _add(self, key: str | None, node: ast.AST) -> None:
        if key and key.strip() and LATIN_WORD.search(key) or (key and CYRILLIC.search(key)):
            self.out.setdefault(key, f"{self.rel}:{getattr(node, 'lineno', 0)}")

    def _skip_tree(self, node: ast.AST) -> None:
        for n in ast.walk(node):
            self.skip.add(id(n))

    def visit_FunctionDef(self, node):  # docstring
        self._skip_doc(node)
        self.generic_visit(node)

    visit_AsyncFunctionDef = visit_FunctionDef
    visit_ClassDef = visit_FunctionDef

    def visit_Module(self, node):
        self._skip_doc(node)
        self.generic_visit(node)

    def _skip_doc(self, node) -> None:
        body = getattr(node, "body", [])
        if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant):
            self.skip.add(id(body[0].value))

    def visit_Call(self, node: ast.Call) -> None:
        name = _call_name(node)
        f = node.func
        if isinstance(f, ast.Attribute) and name in LOG_METHODS:
            self._skip_tree(node)
            return
        for kw in node.keywords:
            if kw.arg in DOC_KWARGS:
                self._skip_tree(kw.value)
        if name in ERROR_CALLS:
            args = list(node.args)
            if name == "HTTPException":
                args = args[1:2] + [kw.value for kw in node.keywords if kw.arg == "detail"]
            for a in args[:1] if name != "HTTPException" else args:
                key = _template(a)
                self._add(key, a)
                self._skip_tree(a)
        self.generic_visit(node)

    def visit_Constant(self, node: ast.Constant) -> None:
        if id(node) in self.skip or not isinstance(node.value, str):
            return
        if CYRILLIC.search(node.value):
            self._add(node.value, node)

    def visit_JoinedStr(self, node: ast.JoinedStr) -> None:
        if id(node) in self.skip:
            return
        key = _template(node)
        if key and CYRILLIC.search(key):
            self._add(key, node)
            self._skip_tree(node)
            return
        self.generic_visit(node)


def collect(root: Path = SRC) -> dict[str, str]:
    out: dict[str, str] = {}
    for path in sorted(root.rglob("*.py")):
        rel = path.relative_to(root)
        if SKIP_DIRS & set(rel.parts):
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        _Collector(str(rel), out).visit(tree)
    return out


def catalog_locales() -> list[str]:
    """有主目录（``<语言>.json``）的语言。"""
    return sorted(p.stem for p in LOCALES_DIR.glob("*.json") if "." not in p.stem)


def _missing(locale: str, found: dict[str, str], catalog: dict[str, str]) -> dict[str, str]:
    # 代码里没有西里尔字母的字符串本身就是英文，英文目录不必重复收录。
    english = locale.split("-")[0] == "en"
    return {k: v for k, v in found.items() if k not in catalog and not (english and not CYRILLIC.search(k))}


def check_locale(locale: str, found: dict[str, str], argv: list[str]) -> int:
    catalog_path = LOCALES_DIR / f"{locale}.json"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    missing = _missing(locale, found, catalog)
    if "--prune" in argv:
        unused = [k for k in catalog if k not in found]
        for k in unused:
            del catalog[k]
        catalog_path.write_text(
            json.dumps(catalog, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )
        print(f"[{locale}] pruned {len(unused)} unused keys", file=sys.stderr)
    for key, where in missing.items():
        print(f"[{locale}] missing: {key!r} ({where})", file=sys.stderr)
    bad = [k for k, v in catalog.items() if not isinstance(v, str) or CYRILLIC.search(v)]
    for key in bad:
        print(f"[{locale}] bad translation: {key!r}", file=sys.stderr)
    print(f"[{locale}] {len(found)} strings, {len(missing)} missing", file=sys.stderr)
    return 1 if missing or bad else 0


def main(argv: list[str]) -> int:
    found = collect()
    locales = catalog_locales()
    if "--locale" in argv:
        locales = [argv[argv.index("--locale") + 1]]
    if "--missing" in argv:
        catalog = json.loads((LOCALES_DIR / f"{locales[0]}.json").read_text(encoding="utf-8"))
        json.dump(_missing(locales[0], found, catalog), sys.stdout, ensure_ascii=False, indent=2)
        return 0
    return max((check_locale(loc, found, argv) for loc in locales), default=0)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
