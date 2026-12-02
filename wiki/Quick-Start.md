# Quick Start

1. Run `npm install`.
2. Run `npm start`.
3. Open `http://localhost:3000`.
4. Open `http://localhost:3000/?demo=1` if you want sample transcript cards for visual testing.
5. Press `O` (or use "Open TV window") to put the TV on its own window. See "Two screens" below.
6. Use manual lines first if the room is noisy or the browser speech engine is unavailable.

## Two screens

- Extend your display instead of mirroring it, so the TV can show something different from the laptop.
- Press `O` or use "Open TV window". Drag the new window to the TV, then press `F` or double-click it for fullscreen.
- The laptop page turns into a board. In "Next card", each AI card is held for a few seconds (the hold time, 0 to 10, default 3) so you can Send now (`Enter`), Edit (`E`) or Reject (`X`). A reject can be taken back for 6 seconds with Undo. An edit left open is dropped after 30 seconds and the original card goes out.
- "Hold TV" keeps cards back until you turn it off. It shows how many are held, and "Discard held" throws them all away.
- "Waiting to be sent" lists what was heard but not yet summarized. Edit or Remove a block, or "Discard all waiting". A block marked "sending" cannot be changed.
- The small dot in the corner of the TV means the laptop page stopped talking to it.
- Keep only one controller window open. The TV follows only one, and the board says so if it hears another. The browser asks before you reload or close the laptop page while the TV is showing cards.
