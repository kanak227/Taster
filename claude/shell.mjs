// Splits a Bash or PowerShell command line into simple commands. Pure.
// It is not a full shell. When it is unsure it says so, and the guard blocks installs.

/** Take here-documents out of a Bash command, because their text is usually not run. */
function heredocs(text) {
  const lines = text.split('\n'), kept = [], bodies = [];
  for (let i = 0; i < lines.length; i++) {
    kept.push(lines[i]);
    for (const m of lines[i].matchAll(/(?<!<)<<(-?)\s*(['"]?)([A-Za-z_]\w*)\2/g)) {
      const body = [];
      while (++i < lines.length && (m[1] ? lines[i].replace(/^\t+/, '') : lines[i]) !== m[3]) body.push(lines[i]);
      bodies.push({ line: kept.at(-1), text: body.join('\n'), expands: !m[2] });
    }
  }
  return { text: kept.join('\n'), bodies };
}

/**
 * Returns { commands: [{ words, before }], nested: [text], sure }.
 * "before" is the separator in front. "nested" holds text the shell runs inside strings.
 */
export function split(input, powershell = false) {
  const nested = [];
  let text = input.replace(/\r\n/g, '\n');
  if (!powershell) {
    const doc = heredocs(text);
    text = doc.text;
    for (const b of doc.bodies) {
      if (/(^|[\s|;&(])(ba|z|da|k)?sh\b/.test(b.line)) nested.push(b.text);
      else if (b.expands) nested.push(...substitutions(b.text));
    }
  }
  const escape = powershell ? '`' : '\\';
  const commands = [];
  let words = [], word = null, before = '', sure = true;
  const endWord = () => { if (word !== null) { words.push(word); word = null; } };
  const endCommand = (sep) => { endWord(); if (words.length) { commands.push({ words, before }); before = sep; } else if (sep.trim()) before += sep; words = []; };

  for (let i = 0; i < text.length; i++) {
    const c = text[i], two = text.slice(i, i + 2);
    if (powershell && (two === "@'" || two === '@"')) {
      const end = text.indexOf(`\n${two[1]}@`, i);
      if (end < 0) { sure = false; break; }
      word = (word ?? '') + text.slice(i + 2, end).trim();
      if (two[1] === '"') nested.push(...substitutions(word));
      i = end + 2;
    } else if (c === escape && i + 1 < text.length) {
      if (text[++i] !== '\n') word = (word ?? '') + text[i];
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) { sure = false; break; }
      word = (word ?? '') + text.slice(i + 1, end);
      i = end;
    } else if (c === '"') {
      let value = '', j = i + 1;
      for (; j < text.length && text[j] !== '"'; j++) {
        if (text[j] === escape && (powershell || '"\\$`\n'.includes(text[j + 1]))) j++;
        value += text[j] ?? '';
      }
      if (j >= text.length) { sure = false; break; }
      nested.push(...substitutions(text.slice(i + 1, j)));
      word = (word ?? '') + value;
      i = j;
    } else if (c === '#' && word === null) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (two === '&&' || two === '||') { endCommand(two); i++; }
    else if (two === '$(' || two === '<(' || two === '>(' || two === '@(') { word = (word ?? '') + (c === '$' ? '$' : ''); endCommand('('); i++; }
    else if (/[>\d]/.test(c) && /^\d?>>?&?\d?/.test(text.slice(i)) && word === null) {
      // A redirection such as 2>&1 or > file. The file name is kept as a word.
      i += /^\d?>>?(&\d|&)?/.exec(text.slice(i))[0].length - 1;
    } else if (c === '>' || c === '<') endWord();
    else if (';|&\n(){}'.includes(c) || (c === '`' && !powershell)) endCommand(c);
    else if (/\s/.test(c) || (powershell && c === ',')) endWord();
    else word = (word ?? '') + c;
  }
  endCommand('');
  return { commands, nested, sure };
}

/** Text inside $( ) and backquotes, which runs even within double quotes. */
function substitutions(text) {
  const found = [];
  for (let i = text.indexOf('$('); i >= 0; i = text.indexOf('$(', i + 2)) {
    let depth = 1, j = i + 2;
    for (; j < text.length && depth; j++) depth += text[j] === '(' ? 1 : text[j] === ')' ? -1 : 0;
    found.push(text.slice(i + 2, depth ? undefined : j - 1));
  }
  for (const m of text.matchAll(/(?<!\\)`([^`]+)`/g)) found.push(m[1]);
  return found;
}
