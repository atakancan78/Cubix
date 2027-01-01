"""Cubix adapter around Graphify: builds the knowledge graph of a project folder, entirely offline.

python cubix_graph.py <project folder> <graph.json> [documents]

Graphify reads code and Markdown. It has no Verse support, so this file adds devices, classes, functions,
imports and calls from .verse files. Nothing is written to the project folder.

With "documents" the language model of Cubix also reads the texts and adds concepts and their relations. That is
the step for which Graphify normally uses a cloud service. Here it only ever reaches the address in
CUBIX_LLM_URL, which must be this computer."""
import json, os, re, sys, types, urllib.request
from pathlib import Path

root, target = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
work = target.parent
work.mkdir(parents=True, exist_ok=True)
os.environ['GRAPHIFY_OUT'] = str(work)
os.chdir(work)

from graphify.build import build
from graphify.cluster import cluster
from graphify.detect import detect
from graphify.export import to_json
from graphify.extract import extract

SKIP = {'.git', 'node_modules', '.godot', 'Library', 'Temp', 'Intermediate', 'Saved', 'DerivedDataCache', 'Binaries', '.urc', '__pycache__', 'dist', 'build'}
DECL = re.compile(r'^(?P<i>[ \t]*)(?P<n>[A-Za-z_]\w*)(?P<s>(?:<[^>\n]*>)*)\s*(?P<p>\([^)\n]*\))?(?P<e>(?:<[^>\n]*>)*)\s*:\s*(?P<t>[^=\n]*)=\s*(?P<v>.*)$')
KIND = re.compile(r'^(class|struct|interface|enum|module)\b(?:<[^>]*>)*\s*(?:\(([^)]*)\))?')


def strip(text):
    text = re.sub(r'<#[\s\S]*?#>', lambda m: re.sub(r'[^\n]', ' ', m[0]), text)
    return re.sub(r'"(?:\\.|[^"\\\n])*"', '""', re.sub(r'#.*', '', text))


def verse_files():
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if x not in SKIP and not x.startswith('.')]
        for f in files:
            if f.endswith('.verse') and not f.endswith('.digest.verse'): yield Path(d) / f


def verse_graph(paths):
    nodes, edges, files = [], [], []
    ident = lambda *p: 'verse_' + re.sub(r'\W+', '_', '_'.join(p)).lower()
    def edge(a, b, rel, src, line, conf='EXTRACTED'):
        edges.append({'source': a, 'target': b, 'relation': rel, 'confidence': conf, 'confidence_score': 1.0 if conf == 'EXTRACTED' else 0.7, 'source_file': src, 'source_location': f'L{line}', 'weight': 1.0})
    for p in paths:
        rel = p.relative_to(root).as_posix()
        text = strip(p.read_text('utf8', 'replace'))
        fid = ident(rel)
        nodes.append({'id': fid, 'label': p.name, 'file_type': 'code', 'source_file': rel, 'source_location': 'L1'})
        info = {'rel': rel, 'fid': fid, 'defs': [], 'lines': text.split('\n')}
        stack = []
        for no, line in enumerate(info['lines'], 1):
            m = DECL.match(line)
            if not m or m['n'] in ('set', 'if', 'for', 'else', 'return', 'case', 'loop', 'block', 'spawn', 'var'): continue
            depth = len(m['i'].expandtabs(4))
            while stack and stack[-1][0] >= depth: stack.pop()
            parent, kind = (stack[-1] if stack else None), KIND.match(m['v'])
            if not kind and not m['p']: continue
            if parent and parent[2] == 'function': continue
            nid = ident(rel, *[s[3] for s in stack], m['n'])
            label = m['n'] if kind else (f'.{m["n"]}()' if parent else f'{m["n"]}()')
            nodes.append({'id': nid, 'label': label, 'file_type': 'code', 'source_file': rel, 'source_location': f'L{no}'})
            edge(parent[1] if parent else fid, nid, 'method' if parent and not kind else 'contains', rel, no)
            k = kind[1] if kind else 'function'
            info['defs'].append({'id': nid, 'name': m['n'], 'kind': k, 'line': no, 'depth': depth, 'bases': re.findall(r'\w+', kind[2] or '') if kind else [], 'owner': parent[1] if parent else fid})
            stack.append((depth, nid, k, m['n']))
        files.append(info)
    types = {d['name']: d['id'] for f in files for d in f['defs'] if d['kind'] != 'function'}
    funcs = {}
    for f in files:
        for d in f['defs']:
            if d['kind'] == 'function': funcs.setdefault(d['name'], []).append(d)
    external = set()
    for f in files:
        for no, line in enumerate(f['lines'], 1):
            u = re.match(r'\s*using\s*\{\s*([^}\s]+)', line)
            if u:
                x = ident('module', u[1])
                if x not in external:
                    external.add(x); nodes.append({'id': x, 'label': u[1], 'file_type': 'concept', 'source_file': '', 'source_location': ''})
                edge(f['fid'], x, 'imports', f['rel'], no)
        for i, d in enumerate(f['defs']):
            for b in d['bases']:
                if b in types: edge(d['id'], types[b], 'inherits', f['rel'], d['line'])
                else:
                    x = ident('type', b)
                    if x not in external:
                        external.add(x); nodes.append({'id': x, 'label': b, 'file_type': 'concept', 'source_file': '', 'source_location': ''})
                    edge(d['id'], x, 'inherits', f['rel'], d['line'])
            end = next((o['line'] - 1 for o in f['defs'][i + 1:] if d['kind'] != 'function' or o['depth'] <= d['depth']), len(f['lines']))
            seen = set()
            for no in range(d['line'], end + 1):
                line = f['lines'][no - 1]
                for t in re.findall(r'\b[a-z_]\w*\b', line):
                    if t in types and types[t] != d['id'] and ('uses', t) not in seen:
                        seen.add(('uses', t)); edge(d['id'], types[t], 'uses', f['rel'], no)
                if d['kind'] != 'function': continue
                for dot, name in re.findall(r'(\.?)\b([A-Za-z_]\w*)(?=\s*[\(\[\)])', line):
                    hits = [x for x in funcs.get(name, []) if x['id'] != d['id']]
                    own = [x for x in hits if x['owner'] == d['owner']]
                    hits = own if own and not dot else hits
                    if hits and ('calls', name) not in seen:
                        seen.add(('calls', name))
                        for x in hits[:3]: edge(d['id'], x['id'], 'calls', f['rel'], no, 'EXTRACTED' if len(hits) == 1 else 'INFERRED')
    return {'nodes': nodes, 'edges': edges, 'hyperedges': []}


def local_model():
    """Graphify talks to models through the package "openai". This stand-in sends the same request to Qwen4 in Cubix."""
    url, key = os.environ['CUBIX_LLM_URL'], os.environ.pop('CUBIX_LLM_KEY')
    if not re.fullmatch(r'http://127\.0\.0\.1:\d+', url): sys.exit('The model address is not on this computer.')
    def wrap(x): return types.SimpleNamespace(**{k: wrap(v) for k, v in x.items()}) if isinstance(x, dict) else [wrap(v) for v in x] if isinstance(x, list) else x
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    class Client:
        def __init__(self, **_): self.chat = types.SimpleNamespace(completions=types.SimpleNamespace(create=self.create))
        def create(self, *, model=None, max_completion_tokens=None, extra_body=None, temperature=None, **body):
            body.update(stream=False, max_tokens=max_completion_tokens or 6000, temperature=0.2, top_p=0.9, reasoning_effort='none', chat_template_kwargs={'enable_thinking': False}, response_format={'type': 'json_object'})
            r = urllib.request.Request(url + '/v1/chat/completions', json.dumps(body).encode(), {'content-type': 'application/json', 'authorization': 'Bearer ' + key})
            d = json.load(opener.open(r, timeout=900))
            d.setdefault('usage', {'prompt_tokens': 0, 'completion_tokens': 0})
            return wrap({'choices': [{'message': {'content': c['message'].get('content')}, 'finish_reason': c.get('finish_reason')} for c in d['choices']], 'usage': {k: d['usage'].get(k, 0) for k in ('prompt_tokens', 'completion_tokens')}})
    sys.modules['openai'] = types.SimpleNamespace(OpenAI=Client)


def read_documents(files):
    os.environ.update(OPENAI_BASE_URL=os.environ['CUBIX_LLM_URL'], OPENAI_MODEL='qwen4', GRAPHIFY_MAX_OUTPUT_TOKENS='6000')
    local_model()
    from graphify.llm import extract_corpus_parallel
    return extract_corpus_parallel(files, backend='openai', api_key='local', root=root, token_budget=9000, max_concurrency=1, cache_root=work, on_chunk_done=lambda i, n, _: print(f'PROGRESS {i + 1}/{n}', file=sys.stderr, flush=True))


found = detect(root, cache_root=work)['files']
paths = [Path(p) if Path(p).is_absolute() else root / p for k in ('code', 'document') for p in found.get(k, [])]
paths = [p for p in paths if p.suffix.lower() not in {'.pdf', '.docx', '.xlsx', '.txt', '.html'}]
parts = [extract(paths, cache_root=work, root=root)] if paths else []
texts, concepts = [], 0
if 'documents' in sys.argv[3:]:
    texts = [Path(p) if Path(p).is_absolute() else root / p for p in found.get('document', [])]
    texts = [p for p in texts if p.suffix.lower() in {'.md', '.mdx', '.txt', '.rst', '.html'} and p.stat().st_size < 400_000][:150]
    if texts:
        r = read_documents(texts); concepts = len(r.get('nodes', []))
        if not concepts: sys.exit('The language model found nothing in the documents.')
        parts.append({k: r.get(k, []) for k in ('nodes', 'edges', 'hyperedges')})
verse = list(verse_files())
if verse: parts.append(verse_graph(verse))
if not any(p['nodes'] for p in parts): sys.exit('EMPTY')
graph = build(parts, directed=True, dedup=False, root=root)
groups = cluster(graph)
to_json(graph, groups, str(target), force=True)
print(json.dumps({'files': len(paths) + len(verse), 'verse': len(verse), 'documents': len(texts), 'concepts': concepts, 'nodes': graph.number_of_nodes(), 'edges': graph.number_of_edges(), 'groups': len(groups)}))
