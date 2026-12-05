// The small Markdown subset the puzzles use, rendered to DOM nodes (no innerHTML):
// # and ## headings, paragraphs, ``` fences, `code`, **bold**, *italic*, [links](https://...).

const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)\s]+\))/;

function inline(text) {
  return text.split(INLINE).filter(Boolean).map((part) => {
    if (part.startsWith('`') && part.endsWith('`')) return node('code', part.slice(1, -1));
    if (part.startsWith('**')) return node('strong', part.slice(2, -2));
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return node('em', part.slice(1, -1));
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link && /^https:\/\//.test(link[2])) {
      const a = node('a', link[1]);
      Object.assign(a, { href: link[2], target: '_blank', rel: 'noopener' });
      return a;
    }
    return document.createTextNode(part);
  });
}

function node(tag, text) {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
}

export function renderMarkdown(md) {
  const out = [];
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let para = [];
  const flush = () => {
    if (!para.length) return;
    const p = document.createElement('p');
    p.append(...inline(para.join(' ')));
    out.push(p);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      flush();
      const body = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) body.push(lines[i]);
      const pre = document.createElement('pre');
      pre.append(node('code', body.join('\n')));
      out.push(pre);
    } else if (/^#{1,3} /.test(line)) {
      flush();
      const level = line.indexOf(' ');
      const h = document.createElement(`h${level}`);
      h.append(...inline(line.slice(level + 1)));
      out.push(h);
    } else if (!line.trim()) {
      flush();
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return out;
}
