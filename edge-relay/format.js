// Build new markup from a small vocabulary. Never forward attributes, site
// HTML, event handlers, URLs, remote images or source widgets into Teams.
const RelayFormat = (() => {
  const tags = /^(p|h[1-6]|b|strong|i|em|u|s|ul|ol|li|pre|code|blockquote|table|thead|tbody|tfoot|th|td|tr|br)$/;
  const omit = 'script,style,button,svg,iframe,template,object,input,textarea,video,audio,img,' +
    'sources-carousel-inline,source-inline-chip,source-footnote,[role="button"],[hidden],[aria-hidden="true"]';
  const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const norm = value => Relay.clean(value).replace(/\s+/gu, '');
  const bytes = value => new TextEncoder().encode(value).length;
  const perPost = 48 * 1024;
  const join = items => ({
    plain: items.map(v => v.plain).join(''),
    html: items.map(v => v.html).join(''),
  });
  function build(node) {
    if (node.nodeType === 3) return { plain: node.textContent, html: escape(node.textContent) };
    if (node.nodeType !== 1 || node.matches(omit)) return { plain: '', html: '' };
    const name = node.tagName.toLowerCase();
    if (name === 'br') return { plain: '\n', html: '<br>' };
    if (name === 'response-element' && node.querySelector('pre')) return build(node.querySelector('pre'));
    if (name === 'pre') {
      const plain = node.innerText.replace(/\r\n?/g, '\n');
      return { plain: plain + '\n', html: '<pre><code>' + escape(plain) + '</code></pre>' };
    }
    const content = join([...node.childNodes].map(build));
    if (!tags.test(name)) return content;
    const sep = /^(p|li|h[1-6]|tr|blockquote)$/.test(name) ? '\n' : /^(th|td)$/.test(name) ? '\t' : '';
    return { plain: content.plain + sep, html: '<' + name + '>' + content.html + '</' + name + '>' };
  }
  function pack(blocks) {
    const parts = [];
    let size = 0, batch = [];
    function flush() {
      if (!batch.length) return;
      const part = join(batch);
      part.plain = Relay.clean(part.plain);
      Relay.demand(part.plain && parts.length < 8, 'size');
      parts.push(part);
      batch = [];
      size = 0;
    }
    for (const block of blocks) {
      const length = bytes(block.html);
      // Keep tables, code and lists intact. If even one block won't fit,
      // fail before posting any of the answer rather than truncating it.
      Relay.demand(length <= perPost, 'size');
      if (size + length > perPost) flush();
      batch.push(block);
      size += length;
    }
    flush();
    return parts;
  }
  function extract(root) {
    if (!root) return [];
    const markdown = [...root.querySelectorAll('.markdown')].filter(el => !el.parentElement.closest('.markdown'));
    const nodes = (markdown.length ? markdown : [root]).flatMap(el => [...el.childNodes]);
    const blocks = nodes.map(build).filter(v => v.plain.trim());
    return pack(blocks);
  }
  function check(part) {
    if (!part || typeof part.html !== 'string' || typeof part.plain !== 'string' || !part.plain.trim() ||
        bytes(part.html) > perPost || bytes(part.plain) > perPost * 2) return false;
    // Text has already been escaped. No HTML attributes or non-formatting tags.
    return part.html.split('<').slice(1).every(s => {
      const i = s.indexOf('>');
      return i > 0 && tags.test(s.slice(0, i).replace(/^\//, ''));
    });
  }
  function matches(el, value) {
    return !!el && norm(Relay.text(el)) === norm(value);
  }
  function post(part, label, index, count) {
    Relay.demand(check(part), 'format');
    const header = '【Gemini】' + (label ? ' ' + label : '') +
      (count > 1 ? ' (' + (index + 1) + '/' + count + ')' : '');
    const rich = /<(?:p|h[1-6]|ul|ol|pre|table|blockquote|b|i|em|strong|code)>/.test(part.html);
    const plain = header + (rich ? '\n' : label ? ' · ' : ' ') + part.plain;
    const html = rich ? '<p><strong>' + escape(header) + '</strong></p>' + part.html : '';
    return { plain, html };
  }
  return { extract, check, matches, post, norm };
})();
