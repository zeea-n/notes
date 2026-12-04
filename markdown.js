// Lightweight monochrome Markdown renderer supporting:
// - ## Subheading (left vertical bar), ### Small heading
// - **bold**, <u>underline</u>, `inline code`
// - Nested unordered lists (-, *) and ordered lists (1.)
// - Pipe tables (| a | b |)

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInline(raw) {
  // Preserve <u>...</u> safely via placeholders before escaping
  const underlines = [];
  let text = raw.replace(/<u>([\s\S]*?)<\/u>/gi, (_, inner) => {
    const idx = underlines.length;
    underlines.push(inner);
    return `@@U_${idx}@@`;
  });

  text = escapeHtml(text);

  // Inline code
  text = text.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Restore underlines (with inline formatting inside)
  text = text.replace(/@@U_(\d+)@@/g, (_, idx) => {
    const inner = escapeHtml(underlines[Number(idx)])
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return `<u>${inner}</u>`;
  });

  return text;
}

function isTableSeparator(line) {
  return /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

export function renderMarkdown(md) {
  if (!md || !md.trim()) return '';

  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*---+\s*$/.test(line)) {
      out.push('<hr />');
      i++;
      continue;
    }

    // Subheading (## or #) -> vertical bar style
    const h2Match = line.match(/^#{1,2}\s+(.+)$/);
    if (h2Match) {
      out.push(`<h2 class="subhead">${renderInline(h2Match[1].trim())}</h2>`);
      i++;
      continue;
    }

    // Small heading (###)
    const h3Match = line.match(/^###\s+(.+)$/);
    if (h3Match) {
      out.push(`<h3 class="subhead-sm">${renderInline(h3Match[1].trim())}</h3>`);
      i++;
      continue;
    }

    // Pipe Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2; // skip header + separator
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      let tbl = '<div class="table-wrap"><table><thead><tr>';
      for (const h of headers) {
        tbl += `<th>${renderInline(h)}</th>`;
      }
      tbl += '</tr></thead><tbody>';
      for (const row of rows) {
        tbl += '<tr>';
        for (let c = 0; c < headers.length; c++) {
          tbl += `<td>${renderInline(row[c] ?? '')}</td>`;
        }
        tbl += '</tr>';
      }
      tbl += '</tbody></table></div>';
      out.push(tbl);
      continue;
    }

    // Lists (unordered & ordered with nesting via leading spaces)
    const listMatch = line.match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
    if (listMatch) {
      const listLines = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
        if (!m) break;
        const indent = m[1].replace(/\t/g, '  ').length;
        const type = /^\d+\.$/.test(m[2]) ? 'ol' : 'ul';
        listLines.push({ indent, type, text: m[3] });
        i++;
      }
      out.push(buildNestedList(listLines));
      continue;
    }

    // Normal paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*---+\s*$/.test(lines[i]) &&
      !/^(\s*)([-*]|\d+\.)\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(renderInline(lines[i].trim()));
      i++;
    }
    out.push(`<p>${paraLines.join('<br />')}</p>`);
  }

  return out.join('\n');
}

function buildNestedList(items) {
  let html = '';
  const stack = []; // { indent, type }

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];

    if (stack.length === 0) {
      stack.push({ indent: item.indent, type: item.type });
      html += `<${item.type}><li>${renderInline(item.text)}`;
      continue;
    }

    const top = stack[stack.length - 1];

    if (item.indent > top.indent) {
      stack.push({ indent: item.indent, type: item.type });
      html += `<${item.type}><li>${renderInline(item.text)}`;
    } else if (item.indent === top.indent && item.type === top.type) {
      html += `</li><li>${renderInline(item.text)}`;
    } else {
      while (stack.length > 0 && stack[stack.length - 1].indent > item.indent) {
        const popped = stack.pop();
        html += `</li></${popped.type}>`;
      }
      if (stack.length > 0 && stack[stack.length - 1].type !== item.type) {
        const popped = stack.pop();
        html += `</li></${popped.type}>`;
        stack.push({ indent: item.indent, type: item.type });
        html += `<${item.type}><li>${renderInline(item.text)}`;
      } else if (stack.length === 0) {
        stack.push({ indent: item.indent, type: item.type });
        html += `<${item.type}><li>${renderInline(item.text)}`;
      } else {
        html += `</li><li>${renderInline(item.text)}`;
      }
    }
  }

  while (stack.length > 0) {
    const popped = stack.pop();
    html += `</li></${popped.type}>`;
  }

  return html;
}
