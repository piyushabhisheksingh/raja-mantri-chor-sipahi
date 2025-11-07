# Raja Mantri Chor Sipahi – Telegram Bot

Telegram implementation of the classic party game using [grammY](https://grammy.dev/).

## Features
- Group-based lobbies with `/newgame`, `/join`, `/leave`, `/status`, and `/reset`.
- Automatic role dealing for 4 players with private role cards.
- Private DM instructions for each role, with the Mantri replying via `/guess`.
- Round summaries with scoring for correct and incorrect guesses.
- Persistent scoring across 10-round series by default (host can switch to best-of-5) with auto-deal timers and fallback guesses if the Mantri is idle.

## Prerequisites
- Node.js 18+
- Telegram bot token from [@BotFather](https://t.me/BotFather)

## Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy the environment template and add your bot token:
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set `BOT_TOKEN`.
3. Start the bot:
   ```bash
   npm start
   ```
   For auto-reload during development:
   ```bash
   npm run dev
   ```

## How to Play (inside a Telegram group)
1. Ensure everyone has DM'd the bot at least once (`/start`) so it can whisper roles.
2. Host runs `/newgame` and is auto-added to the lobby.
3. Other players use `/join` until there are exactly 4 players (default series is 10 rounds; `/rounds 5` shortens it).
4. Host runs `/deal` to assign roles.
5. Everyone checks their DM. The Mantri replies in DM with `/guess <player name>` (example: `/guess @chor_player`) to accuse the Chor.
6. After each guess, the group chat receives the round summary plus running totals. A fresh round auto-deals after 30 seconds if the host does nothing, and if the Mantri doesn’t pick within 60 seconds the bot auto-guesses to keep the match moving. Use `/deal` to speed it up or `/reset` for a fresh lobby.

## Commands
| Command | Where | Description |
| --- | --- | --- |
| `/start` | Anywhere | Shows instructions and tips. |
| `/newgame` | Group | Creates/overrides a lobby and auto-adds the host. |
| `/join` | Group | Adds yourself to the current lobby (max 4 players). |
| `/leave` | Group | Leaves the lobby. If the host leaves, leadership passes to the next player. |
| `/status` | Group | Shows roster and current phase. |
| `/deal` (alias `/begin`, `/startgame`) | Group | Host-only. Deals roles once lobby has 4 players. |
| `/reset` | Group | Host-only. Clears the lobby entirely. |
| `/rounds 5` or `/rounds 10` | Group | Host-only. Sets how many rounds to play before the match ends. |
| `/guess <player>` | Private DM | Mantri-only. Accuse the Chor within 60 s of the deal. |

## Notes
- The bot stores lobby state in memory. Restarting the process clears all games and score totals.
- The inline keyboard guess flow works best when the Mantri keeps the DM open until a guess is made.
