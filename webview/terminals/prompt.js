// What an agent's prompt holds, read from the terminal's screen, so a command is typed only where
// it can't land on a draft or answer a question. Both agents draw the prompt the same way: a mark
// in the first column (Claude Code ❯, Codex ›), a space, then the text, whose other lines start
// with two spaces; an empty one may show a hint, dimmed. A menu (a permission, a folder to trust)
// has its mark or its cursor elsewhere, and shell mode has another mark (!).
//
// Shared by the extension's tests (CommonJS) and the view (a script that declares agentPrompt).

const agentPrompt = (() => {
  const MARK = /^[❯›]\s/;
  const row = (buffer, y) => buffer.getLine(buffer.baseY + y);
  const text = (line) => line?.translateToString(true) ?? "";

  // Nothing typed: the cursor right after the mark, and only a dimmed hint in front of it
  function empty(buffer) {
    const line = row(buffer, buffer.cursorY);
    if (buffer.cursorX !== 2 || !MARK.test(text(line).padEnd(2))) return false;
    for (let x = 2; x < line.length; x++) {
      const cell = line.getCell(x);
      if (cell.getChars().trim() && !cell.isDim()) return false;
    }
    return !/^ {2}\S/.test(text(row(buffer, buffer.cursorY + 1))); // a draft whose first line is empty
  }

  // The prompt holds this command and nothing else, up to the cursor. Spaces don't count: a long
  // command wraps, at a space or inside a word
  function holds(buffer, command) {
    let typed = "";
    for (let y = buffer.cursorY; y >= 0; y--) {
      const line = text(row(buffer, y));
      typed = line.slice(MARK.test(line) ? 2 : 0) + typed;
      if (MARK.test(line)) return typed.replace(/\s/g, "") === command.replace(/\s/g, "");
    }
    return false;
  }

  return { empty, holds };
})();
if (typeof module === "object") module.exports = { ...agentPrompt };
