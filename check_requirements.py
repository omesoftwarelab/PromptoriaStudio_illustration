from __future__ import annotations

import argparse
import ast
import importlib.metadata as metadata
import os
import sys
import tokenize
from collections import defaultdict
from pathlib import Path

try:
    import pathspec
    from packaging.requirements import Requirement
    from packaging.utils import canonicalize_name
except ImportError:
    raise SystemExit('python -m pip install pathspec packaging を実行してください。')

EXCLUDED_DIRS = {'.git', '.venv', 'venv', '__pycache__', 'node_modules', 'usr-data', 'cache', 'site-packages'}
EXCLUDED_FILES = {'check_requirements.py', 'find_unused_functions.py'}
FALLBACK = {'PIL': 'Pillow', 'cv2': 'opencv-python', 'yaml': 'PyYAML', 'bs4': 'beautifulsoup4', 'sklearn': 'scikit-learn', 'dotenv': 'python-dotenv', 'fitz': 'PyMuPDF', 'dateutil': 'python-dateutil', 'win32api': 'pywin32', 'win32con': 'pywin32', 'win32gui': 'pywin32', 'flask': 'Flask'}


def scan_files(root, excludes):
    # 各階層の .gitignore を順に適用する。除外ディレクトリには入らない。
    def visit(directory, rules):
        ignore = directory / '.gitignore'
        if ignore.is_file():
            rules = rules + [(directory, pathspec.GitIgnoreSpec.from_lines(ignore.read_text(encoding='utf-8-sig').splitlines()))]
        for p in sorted(directory.iterdir()):
            if p.is_symlink() or p.name in EXCLUDED_DIRS or p.name in excludes:
                continue
            ignored = False
            for base, spec in rules:
                rel = p.relative_to(base).as_posix() + ('/' if p.is_dir() else '')
                result = spec.check_file(rel)
                if result.include is not None:
                    ignored = result.include
            if ignored:
                continue
            if p.is_dir():
                yield from visit(p, rules)
            elif p.suffix.lower() == '.py':
                yield p
    yield from visit(root, [])


def main():
    parser = argparse.ArgumentParser(description='Python依存ライブラリ調査（既存requirementsは変更しない）')
    parser.add_argument('root', nargs='?', type=Path, default=Path(__file__).resolve().parent)
    parser.add_argument('--exclude', action='append', default=[], help='追加除外ファイル名・フォルダ名')
    args = parser.parse_args()
    root = args.root.resolve()
    if not root.is_dir():
        parser.error('対象フォルダが存在しません。')
    files = list(scan_files(root, EXCLUDED_FILES | set(args.exclude)))
    local = {p.relative_to(root).parts[0].removesuffix('.py') for p in files}
    stdlib = sys.stdlib_module_names | set(sys.builtin_module_names)
    imports = defaultdict(set)
    errors = []
    for p in files:
        try:
            with tokenize.open(p) as f:
                tree = ast.parse(f.read(), filename=str(p))
        except (OSError, SyntaxError, UnicodeError) as exc:
            errors.append(f'{p.relative_to(root)}: {exc}')
            continue
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
                names = [node.module]
            for name in names:
                top = name.split('.')[0]
                if top not in stdlib and top not in local:
                    imports[top].add(f'{p.relative_to(root)}:{node.lineno}')
    existing = defaultdict(list)
    unparsed = []
    reqfile = root / 'requirements.txt'
    if reqfile.exists():
        for raw in reqfile.read_text(encoding='utf-8-sig').splitlines():
            line = raw.strip()
            if not line or line.startswith('#'):
                continue
            try:
                req = Requirement(line.split(' #', 1)[0].strip())
                existing[canonicalize_name(req.name)].append((req, raw))
            except Exception:
                unparsed.append(raw)
    mapping = metadata.packages_distributions()
    found = defaultdict(set)
    display = {}
    unknown = []
    ambiguous = []
    protected = set()
    for name, locations in sorted(imports.items()):
        choices = {canonicalize_name(d): d for d in mapping.get(name, [])}
        if len(choices) > 1:
            protected.update(choices)
            ambiguous.append(f'{name}: {", ".join(sorted(choices.values()))}\n    ' + '\n    '.join(sorted(locations)))
            continue
        if not choices:
            if name not in FALLBACK:
                unknown.append(f'{name}: ' + ', '.join(sorted(locations)))
                continue
            d = FALLBACK[name]
        else:
            d = next(iter(choices.values()))
        key = canonicalize_name(d)
        display[key] = d
        found[key].update(locations)
    lines = [f'対象: {root}', f'Pythonファイル: {len(files)}', '', '[使用中の外部ライブラリ]']
    additions, removals, changes, missing, candidate = [], [], [], [], []
    for key in sorted(found):
        name = display[key]
        try:
            dist = metadata.distribution(name)
            name = dist.metadata.get('Name') or name
            version = dist.version
        except metadata.PackageNotFoundError:
            version = None
            missing.append(name)
        lines.append(f'{name} ({version or "未インストール"})')
        lines.extend('    ' + x for x in sorted(found[key]))
        if key not in existing:
            additions.append(name)
            candidate.append(f'{name}=={version}' if version else name)
        else:
            for req, raw in existing[key]:
                candidate.append(raw)
                if version and req.specifier and not req.specifier.contains(version, prereleases=True):
                    changes.append(f'{raw} / インストール済み: {version}')
    for key, entries in sorted(existing.items()):
        if key not in found:
            # 間接依存・動的import等を考慮し、既存項目は候補にも保持する。
            candidate.extend(raw for _, raw in entries)
            if key not in protected:
                removals.extend(raw for _, raw in entries)
    candidate.extend(unparsed)
    for title, values in [('追加候補', additions), ('削除候補（未参照・要確認）', removals), ('バージョン不一致', changes), ('未インストール（パッケージ名推定含む）', missing), ('パッケージ名不明', unknown), ('複数パッケージ候補（要確認）', ambiguous), ('既存の特殊指定（保持）', unparsed), ('解析エラー', errors)]:
        lines.extend(['', f'[{title}]', *(values or ['なし'])])
    lines.extend(['', '[注意]', '削除候補は自動削除しません。既存の指定は候補ファイルにも保持します。', '動的import・間接依存・条件付きimport・名前空間パッケージは手動確認が必要です。', '不明・複数候補・解析エラーがある場合は候補ファイルが不完全な可能性があります。'])
    report = '\n'.join(lines) + '\n'
    (root / 'requirements_report.txt').write_text(report, encoding='utf-8')
    (root / 'requirements_candidate.txt').write_text('\n'.join(candidate) + '\n', encoding='utf-8')
    print(report)
    print('出力: requirements_report.txt / requirements_candidate.txt')


if __name__ == '__main__':
    main()
