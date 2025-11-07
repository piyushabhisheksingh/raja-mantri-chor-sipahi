import { Bot, Keyboard } from "grammy";
import dotenv from "dotenv";

dotenv.config();

const token = process.env.BOT_TOKEN;

if (!token) {
  console.error("BOT_TOKEN is missing. Provide it via the environment or .env file.");
  process.exit(1);
}

const bot = new Bot(token);

const MAX_PLAYERS = 4;
const ROLES = ["Raja", "Mantri", "Chor", "Sipahi"];
const ROLE_POINTS_CORRECT = {
  Raja: 1000,
  Mantri: 500,
  Chor: 0,
  Sipahi: 100,
};
const ROLE_POINTS_WRONG = {
  Raja: 800,
  Mantri: 0,
  Chor: 1000,
  Sipahi: 200,
};
const DEFAULT_TARGET_ROUNDS = 10;
const ALLOWED_TARGET_ROUNDS = [5, 10];
const AUTO_DEAL_DELAY_MS = 30000;
const AUTO_GUESS_DELAY_MS = 60000;

const games = new Map();

const COMMANDS = [
  { command: "start", description: "How to use the bot" },
  { command: "newgame", description: "Create/override a lobby (group)" },
  { command: "join", description: "Join the current lobby (group)" },
  { command: "leave", description: "Leave the lobby (group)" },
  { command: "status", description: "Show lobby players (group)" },
  { command: "deal", description: "Host deals roles when 4 players ready" },
  { command: "reset", description: "Host wipes the lobby" },
  { command: "rounds", description: "Host sets total rounds (5 or 10)" },
  { command: "guess", description: "Mantri-only, DM command to accuse the Chor" },
];

bot.command("start", async (ctx) => {
  const lines = [
    "👑 Welcome to *Raja Mantri Chor Sipahi*!",
    "",
    "Use this bot inside a group to run a round:",
    "• `/newgame` – start a lobby (host auto-joins)",
    "• `/join` – add yourself (need 4 players)",
    "• `/status` – see who is in",
    "• `/deal` – host deals roles once 4 players joined",
    "• `/leave` or `/reset` – exit or wipe the lobby",
    "",
    "All roles are delivered privately. If you're the Mantri, DM me `/guess <player name>`.",
    "",
    "_Tip:_ Everyone should DM this bot at least once so it can send private role cards.",
  ];

  await ctx.reply(lines.join("\n"), { parse_mode: "Markdown" });
});

bot.command("newgame", async (ctx) => {
  if (!isGroupChat(ctx)) {
    return ctx.reply("Start the game inside a group chat.");
  }
  const chatId = ctx.chat.id;
  const host = toPlayer(ctx.from);

  const existing = games.get(chatId);
  if (existing) {
    clearAutoDeal(existing);
    clearAutoGuess(existing);
  }

  games.set(chatId, {
    chatId,
    hostId: host.userId,
    players: [host],
    phase: "waiting",
    scores: {
      [host.userId]: 0,
    },
    roundsPlayed: 0,
    targetRounds: DEFAULT_TARGET_ROUNDS,
    autoDealTimer: undefined,
    autoGuessTimer: undefined,
  });

  await ctx.reply(
    `New lobby created. ${mention(host)} is the host.\n` +
      "Ask 3 friends to `/join`, then use `/deal` to assign roles."
  );
});

bot.command("join", async (ctx) => {
  if (!isGroupChat(ctx)) {
    return ctx.reply("Join commands only work inside the group where the game is running.");
  }
  const chatId = ctx.chat.id;
  const game = games.get(chatId);

  if (!game) {
    return ctx.reply("No active lobby. Use `/newgame` to create one first.");
  }

  const player = toPlayer(ctx.from);

  if (game.players.some((p) => p.userId === player.userId)) {
    return ctx.reply("You are already in this lobby.");
  }

  if (game.players.length >= MAX_PLAYERS) {
    return ctx.reply("Lobby is already full. Someone must `/leave` first.");
  }

  game.players.push(player);
  game.scores[player.userId] ??= 0;
  await ctx.reply(`${mention(player)} joined (${game.players.length}/${MAX_PLAYERS}).`);

  if (game.players.length === MAX_PLAYERS) {
    const promptKeyboard = new Keyboard().text("/deal").resized().oneTime();
    await ctx.reply("🎉 Lobby is full! Host, tap /deal to assign roles.", {
      reply_markup: promptKeyboard,
    });
    maybeScheduleAutoDeal(game);
  }
});

bot.command("leave", async (ctx) => {
  if (!isGroupChat(ctx)) {
    return ctx.reply("Leave the lobby from inside the group chat.");
  }

  const chatId = ctx.chat.id;
  const game = games.get(chatId);
  if (!game) {
    return ctx.reply("No lobby to leave.");
  }

  clearAutoDeal(game);
  clearAutoGuess(game);

  const playerId = ctx.from?.id;
  if (!playerId) {
    return;
  }

  const index = game.players.findIndex((p) => p.userId === playerId);
  if (index === -1) {
    return ctx.reply("You are not part of this lobby.");
  }

  const [removed] = game.players.splice(index, 1);
  delete game.scores[playerId];
  const wasHost = playerId === game.hostId;
  if (wasHost && game.players.length > 0) {
    game.hostId = game.players[0].userId;
  }

  if (game.players.length === 0) {
    clearAutoDeal(game);
    games.delete(chatId);
    return ctx.reply(`${mention(removed)} left. Lobby closed.`);
  }

  await ctx.reply(
    `${mention(removed)} left the lobby.${wasHost ? ` Host passed to ${mention(game.players[0])}.` : ""}`
  );
});

bot.command("status", async (ctx) => {
  if (!isGroupChat(ctx)) {
    return ctx.reply("Use `/status` inside the group running the game.");
  }

  const chatId = ctx.chat.id;
  const game = games.get(chatId);
  if (!game) {
    return ctx.reply("No active lobby. Use `/newgame` to begin.");
  }

  const lines = game.players.map((player, index) => {
    const flag = player.userId === game.hostId ? " (host)" : "";
    return `${index + 1}. ${mention(player)}${flag}`;
  });

  const roster = lines.length ? lines.join("\n") : "No players yet";
  const scoreLines =
    game.players
      .map((player) => `${mention(player)} – ${game.scores[player.userId] ?? 0} pts`)
      .join("\n") || "No scores yet.";

  await ctx.reply(
    `Lobby: ${game.players.length}/${MAX_PLAYERS} players\nPhase: ${game.phase}\nRounds: ${game.roundsPlayed}/${game.targetRounds}\n\nPlayers:\n${roster}\n\nScores:\n${scoreLines}`
  );
});

bot.command("reset", async (ctx) => {
  if (!isGroupChat(ctx)) {
    return ctx.reply("`/reset` only works in the group running the game.");
  }

  const chatId = ctx.chat.id;
  const game = games.get(chatId);

  if (!game) {
    return ctx.reply("Nothing to reset.");
  }

  if (ctx.from?.id !== game.hostId) {
    return ctx.reply("Only the host can reset the lobby.");
  }

  clearAutoDeal(game);
  clearAutoGuess(game);
  games.delete(chatId);
  await ctx.reply("Lobby reset. Use `/newgame` to start again.");
});

bot.command("rounds", async (ctx) => {
  if (!isGroupChat(ctx)) {
    return ctx.reply("Configure rounds from inside the game group.");
  }

  const chatId = ctx.chat.id;
  const game = games.get(chatId);

  if (!game) {
    return ctx.reply("Start a lobby with `/newgame` first.");
  }

  if (ctx.from?.id !== game.hostId) {
    return ctx.reply("Only the host can configure total rounds.");
  }

  const rawArg = (ctx.match ?? "").trim();
  const value = Number(rawArg);

  if (!ALLOWED_TARGET_ROUNDS.includes(value)) {
    return ctx.reply("Pick either 5 or 10 rounds. Example: `/rounds 5`", { parse_mode: "Markdown" });
  }

  game.targetRounds = value;
  if (game.roundsPlayed >= value) {
    game.phase = "finished";
  } else if (game.phase === "finished") {
    game.phase = "waiting";
  }

  if (game.phase === "waiting") {
    maybeScheduleAutoDeal(game);
  } else {
    clearAutoDeal(game);
  }

  await ctx.reply(`Target rounds set to ${value}. Currently played: ${game.roundsPlayed}.`);
});

bot.command("guess", async (ctx) => {
  if (ctx.chat?.type !== "private") {
    return ctx.reply("Use `/guess` in a private chat with the bot.", { parse_mode: "Markdown" });
  }

  const playerId = ctx.from?.id;
  if (!playerId) {
    return;
  }

  const args = (ctx.match ?? "").trim();
  if (!args) {
    return ctx.reply("Usage: `/guess <player name or @username>`", { parse_mode: "Markdown" });
  }

  const activeGames = [...games.values()].filter(
    (game) => game.mantriId === playerId && game.phase === "awaiting_guess"
  );

  if (activeGames.length === 0) {
    return ctx.reply("You are not the Mantri in any active game right now.");
  }

  const game = activeGames[0];
  const guessedPlayer = resolvePlayer(game, args);

  if (!guessedPlayer) {
    const names = game.players.map((player) => mention(player)).join(", ");
    return ctx.reply(`Could not find a player matching "${args}". Try one of: ${names}.`);
  }

  if (guessedPlayer.userId === playerId) {
    return ctx.reply("You cannot accuse yourself.");
  }

  clearAutoGuess(game);
  const correct = guessedPlayer.userId === game.chorId;
  await ctx.reply(
    `You accused ${mention(guessedPlayer)}. ${correct ? "Great job! Relaying the result…" : "Let's see what the court says…"}`,
    { parse_mode: "Markdown" }
  );
  await announceRoundResult(ctx, game, guessedPlayer, correct);
  resetRound(game);
});

bot.command(["deal", "begin", "startgame"], async (ctx) => {
  if (!isGroupChat(ctx)) {
    return ctx.reply("Deal the cards inside the group chat.");
  }

  const chatId = ctx.chat.id;
  const game = games.get(chatId);

  if (!game) {
    return ctx.reply("No lobby found. Use `/newgame` first.");
  }

  if (ctx.from?.id !== game.hostId) {
    return ctx.reply("Only the host can deal the roles.");
  }

  const validation = validateReadyToDeal(game);
  if (!validation.ok) {
    return ctx.reply(validation.message);
  }

  clearAutoDeal(game);
  await beginRound(game, (text) => ctx.reply(text), ctx.api);
});

bot.catch((err) => {
  console.error("Telegram error", err);
});

async function bootstrap() {
  await bot.api.setMyCommands(COMMANDS);
  await bot.start({
    onStart: (info) => {
      console.log(`Bot @${info.username} is running.`);
    },
  });
}

bootstrap().catch((error) => {
  console.error("Failed to launch bot", error);
  process.exit(1);
});

function isGroupChat(ctx) {
  return !!ctx.chat && ctx.chat.type !== "private";
}

function toPlayer(user) {
  return {
    userId: user?.id ?? 0,
    firstName: user?.first_name ?? "Player",
    username: user?.username,
  };
}

function mention(player) {
  return player.username ? `@${player.username}` : player.firstName;
}

function assignRoles(game) {
  const shuffledRoles = shuffleArray([...ROLES]);
  const roles = {};
  game.players.forEach((player, index) => {
    roles[player.userId] = shuffledRoles[index];
  });

  game.roles = roles;
  game.rajaId = findByRole(game, "Raja");
  game.mantriId = findByRole(game, "Mantri");
  game.chorId = findByRole(game, "Chor");
  game.sipahiId = findByRole(game, "Sipahi");
}

function findByRole(game, role) {
  return game.players.find((p) => game.roles?.[p.userId] === role)?.userId;
}

async function notifyPlayers(api, game) {
  const failures = [];
  for (const player of game.players) {
    const role = game.roles?.[player.userId];
    const hints = getRoleHint(role);
    try {
      await api.sendMessage(
        player.userId,
        `🎴 You are *${role}*.\n${hints}`,
        {
          parse_mode: "Markdown",
        }
      );
    } catch (error) {
      console.error("Failed to DM player", player, error);
      failures.push(player);
    }
  }
  return failures;
}

function getRoleHint(role) {
  switch (role) {
    case "Raja":
      return "Stay calm; your throne is safe regardless of the outcome.";
    case "Mantri":
      return "Find the Chor. DM me `/guess <player name>` within 60 seconds to choose.";
    case "Chor":
      return "Lay low. If the Mantri guesses wrong, you take the jackpot.";
    case "Sipahi":
      return "You guard the kingdom. Root for the Mantri to guess correctly.";
    default:
      return "Play fair and have fun!";
  }
}

function validateReadyToDeal(game) {
  if (game.players.length !== MAX_PLAYERS) {
    return { ok: false, message: `Need exactly ${MAX_PLAYERS} players before dealing.` };
  }

  if (game.phase === "finished") {
    return {
      ok: false,
      message: `Target of ${game.targetRounds} rounds already completed. Use /reset for a fresh lobby or /rounds 10 to extend.`,
    };
  }

  if (game.phase === "awaiting_guess") {
    return { ok: false, message: "Roles already dealt. Wait for the Mantri to make a guess." };
  }

  return { ok: true };
}

async function beginRound(game, sendMessage, api) {
  assignRoles(game);
  const failedDMs = await notifyPlayers(api, game);

  game.phase = "awaiting_guess";

  const reminder =
    failedDMs.length > 0
      ? `\n⚠️ Could not DM: ${failedDMs.map(mention).join(", ")}. Ask them to /start the bot privately.`
      : "";

  await sendMessage("Roles dealt! Check your DMs. Mantri, use the private keyboard to guess the Chor." + reminder);
  scheduleAutoGuess(game);
}

function maybeScheduleAutoDeal(game) {
  if (game.autoDealTimer || game.phase !== "waiting" || game.players.length !== MAX_PLAYERS) {
    return;
  }

  game.autoDealTimer = setTimeout(() => {
    autoDeal(game.chatId).catch((error) => console.error("Auto deal failed", error));
  }, AUTO_DEAL_DELAY_MS);
}

function clearAutoDeal(game) {
  if (game.autoDealTimer) {
    clearTimeout(game.autoDealTimer);
    game.autoDealTimer = undefined;
  }
}

async function autoDeal(chatId) {
  const game = games.get(chatId);
  if (!game) {
    return;
  }

  game.autoDealTimer = undefined;
  if (game.phase !== "waiting") {
    return;
  }

  const validation = validateReadyToDeal(game);
  if (!validation.ok) {
    return;
  }

  await bot.api.sendMessage(chatId, "⏱️ No one dealt for 30 seconds. Dealing automatically...");
  await beginRound(game, (text) => bot.api.sendMessage(chatId, text), bot.api);
}

function scheduleAutoGuess(game) {
  clearAutoGuess(game);
  if (!game.mantriId) {
    return;
  }

  game.autoGuessTimer = setTimeout(() => {
    autoGuess(game.chatId).catch((error) => console.error("Auto guess failed", error));
  }, AUTO_GUESS_DELAY_MS);
}

function clearAutoGuess(game) {
  if (game.autoGuessTimer) {
    clearTimeout(game.autoGuessTimer);
    game.autoGuessTimer = undefined;
  }
}

async function autoGuess(chatId) {
  const game = games.get(chatId);
  if (!game || game.phase !== "awaiting_guess" || !game.mantriId) {
    return;
  }

  game.autoGuessTimer = undefined;
  const suspects = game.players.filter((player) => player.userId !== game.mantriId);
  if (suspects.length === 0) {
    return;
  }

  const guessedPlayer = suspects[Math.floor(Math.random() * suspects.length)];
  await bot.api.sendMessage(chatId, "⏱️ Mantri didn't guess within 60 seconds. Auto-guessing now...");
  const correct = guessedPlayer.userId === game.chorId;
  await announceRoundResult({ api: bot.api }, game, guessedPlayer, correct);
  resetRound(game);
}

async function announceRoundResult(ctx, game, guessedPlayer, correct) {
  const pointsTable = correct ? ROLE_POINTS_CORRECT : ROLE_POINTS_WRONG;
  const chorPlayer = game.players.find((p) => p.userId === game.chorId) ?? guessedPlayer;
  const guessedName = escapeMarkdown(mention(guessedPlayer));
  const chorName = escapeMarkdown(mention(chorPlayer));
  const verdict = correct
    ? `✅ Mantri caught ${guessedName} (the Chor).`
    : `❌ Wrong guess! ${chorName} escapes.`;

  const roundSummary = game.players
    .map((player) => {
      const role = game.roles?.[player.userId];
      const earned = pointsTable[role] ?? 0;
      game.scores[player.userId] = (game.scores[player.userId] ?? 0) + earned;
      return `${escapeMarkdown(mention(player))} – ${role} – ${earned} pts`;
    })
    .join("\n");

  game.roundsPlayed += 1;

  const totalScores = game.players
    .map((player) => `${escapeMarkdown(mention(player))} – ${game.scores[player.userId]} pts total`)
    .join("\n");

  const targetReached = game.roundsPlayed >= game.targetRounds;
  const nextSteps = targetReached
    ? "\n\n🎉 Target rounds complete! Host can /reset or extend with `/rounds 10`."
    : "\n\n_Play again?_ Host can /deal to reuse the lobby, /reset to clear it, or wait 30s for auto-deal.";

  await ctx.api.sendMessage(
    game.chatId,
    `${verdict}\n\n*Round ${game.roundsPlayed}/${game.targetRounds}:*\n${roundSummary}\n\n*Total Scores:*\n${totalScores}${nextSteps}`,
    {
      parse_mode: "Markdown",
    }
  );
}

function resetRound(game) {
  game.phase = game.roundsPlayed >= game.targetRounds ? "finished" : "waiting";
  clearAutoGuess(game);
  game.roles = undefined;
  game.rajaId = undefined;
  game.mantriId = undefined;
  game.chorId = undefined;
  game.sipahiId = undefined;

  if (game.phase === "waiting") {
    maybeScheduleAutoDeal(game);
  } else {
    clearAutoDeal(game);
  }
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function escapeMarkdown(text = "") {
  return text.replace(/([_*\[\]()~`>#+-=|{}.!\\])/g, "\\$1");
}

function resolvePlayer(game, query) {
  const normalized = query.replace(/^@/, "").toLowerCase();
  return (
    game.players.find((player) => player.username?.toLowerCase() === normalized) ||
    game.players.find((player) => player.firstName.toLowerCase() === normalized) ||
    game.players.find((player) => mention(player).toLowerCase() === normalized)
  );
}
