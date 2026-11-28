#!/usr/bin/env python3
"""Confere links relativos dos Markdown e caminhos citados nos blueprints YAML.

Uso: python3 scripts/check_docs.py [raiz]
Sai com código 1 se algum destino ou âncora não existir.
"""

import re
import sys
import unicodedata
from pathlib import Path

SKIP_DIRS = {".git", ".venv", "node_modules", "media", "staticfiles", ".ruff_cache"}
MD_LINK = re.compile(r"!?\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
YAML_PATH = re.compile(
    r"(?<![\w/])((?:\.\./)+[^\s\"',\]]+"
    r"|(?:blueprint|handbook)/[^\s\"',\]]+\.(?:md|yaml))"
)
HEADING = re.compile(r"^#{1,6}\s+(.*?)\s*#*\s*$")


def iter_files(root: Path, suffixes: tuple[str, ...]):
    for path in sorted(root.rglob("*")):
        if path.suffix in suffixes and not SKIP_DIRS.intersection(path.relative_to(root).parts):
            yield path


def strip_code(text: str) -> str:
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    return re.sub(r"`[^`\n]*`", "", text)


def slugify(heading: str) -> str:
    heading = re.sub(r"`|\*|_(?=\w)|(?<=\w)_", "", heading)
    heading = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading).strip().lower()
    heading = unicodedata.normalize("NFC", heading)
    heading = "".join(ch for ch in heading if ch.isalnum() or ch in " -_")
    return heading.replace(" ", "-")


def anchors(path: Path) -> set[str]:
    text = re.sub(r"```.*?```", "", path.read_text(encoding="utf-8"), flags=re.S)
    found: dict[str, int] = {}
    result = set()
    for line in text.splitlines():
        match = HEADING.match(line)
        if match:
            slug = slugify(match.group(1))
            count = found.get(slug, 0)
            found[slug] = count + 1
            result.add(slug if count == 0 else f"{slug}-{count}")
    return result


def check_target(source: Path, target: str) -> str | None:
    if "<" in target or re.match(r"^[a-z][a-z0-9+.-]*:", target) or target.startswith("//"):
        return None
    path_part, _, anchor = target.partition("#")
    destination = (source.parent / path_part).resolve() if path_part else source
    if not destination.exists():
        return f"destino inexistente: {target}"
    if anchor and destination.suffix == ".md":
        if unicodedata.normalize("NFC", anchor.lower()) not in anchors(destination):
            return f"âncora inexistente: {target}"
    return None


def main() -> int:
    root = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    errors: list[str] = []
    checked = 0
    for md in iter_files(root, (".md",)):
        checked += 1
        for target in MD_LINK.findall(strip_code(md.read_text(encoding="utf-8"))):
            if error := check_target(md, target):
                errors.append(f"{md.relative_to(root)}: {error}")
    for yml in iter_files(root / "architecture", (".yaml", ".yml")):
        checked += 1
        for target in YAML_PATH.findall(yml.read_text(encoding="utf-8")):
            if error := check_target(yml, target):
                errors.append(f"{yml.relative_to(root)}: {error}")
    for error in errors:
        print(error)
    if errors:
        print(f"Documentação: {len(errors)} problema(s) em {checked} arquivos.")
        return 1
    print(f"Documentação: {checked} arquivos conferidos, nenhum link quebrado.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
