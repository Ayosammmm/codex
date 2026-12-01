const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const {
  AttachmentBuilder,
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  InteractionContextType,
  MessageFlags,
  MessageType,
  OAuth2Scopes,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');

/*
 * Bot Discord de Codex : exporte les messages d'un salon, d'un message à un autre (inclus), dans un fichier JSON
 * à importer dans Codex (page « Importer depuis Discord » d'un univers : bouton sur les pages Roleplay et Histoires).
 * - /codex-roleplay debut fin [salon] : pour un fil de lieu du roleplay ;
 * - /codex-story debut fin [salon]    : pour un nouvel épisode d'histoire.
 * Les deux produisent le même format (seul `kind` change : destination proposée par défaut dans Codex).
 * Intervenants : un compte Discord, ou un personnage d'un bot à webhooks (Tupperbox, PluralKit…) reconnu à son nom.
 * Configuration : .env à la racine du projet (DISCORD_TOKEN, DISCORD_GUILD_ID facultatif).
 */

const MAX_MESSAGES = 5000;
const TOKEN = process.env.DISCORD_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID || null;

if (!TOKEN) {
  console.error('DISCORD_TOKEN manquant dans le .env à la racine du projet (voir .env.example).');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Commandes
// ---------------------------------------------------------------------------

const TEXT_CHANNELS = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread, ChannelType.GuildVoice];

const command = (name, description) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('debut').setDescription('Identifiant (ou lien) du premier message').setRequired(true))
    .addStringOption((o) => o.setName('fin').setDescription('Identifiant (ou lien) du dernier message, plus récent').setRequired(true))
    .addChannelOption((o) => o.setName('salon').setDescription('Salon des messages (par défaut : celui-ci)').addChannelTypes(...TEXT_CHANNELS));

const COMMANDS = {
  'codex-roleplay': { kind: 'roleplay', builder: command('codex-roleplay', 'Exporte des messages vers un fil de lieu du roleplay de Codex') },
  'codex-story': { kind: 'story', builder: command('codex-story', 'Exporte des messages vers un nouvel épisode d’une histoire de Codex') },
};

// ---------------------------------------------------------------------------
// Récupération des messages
// ---------------------------------------------------------------------------

/** Identifiant d'un message à partir de son id ou de son lien (https://discord.com/channels/…/…/<id>). */
const messageIdOf = (value) => /(\d{15,25})\s*\/?\s*$/.exec(String(value || '').trim())?.[1] || null;

/** Messages du salon de `fromId` à `toId` inclus, du plus ancien au plus récent. */
async function fetchRange(channel, fromId, toId) {
  if (BigInt(fromId) > BigInt(toId)) [fromId, toId] = [toId, fromId];
  const first = await channel.messages.fetch(fromId).catch(() => null);
  if (!first) throw new Error(`Message de début introuvable dans <#${channel.id}>.`);
  const last = await channel.messages.fetch(toId).catch(() => null);
  if (!last) throw new Error(`Message de fin introuvable dans <#${channel.id}>.`);

  const end = BigInt(toId);
  const out = [first];
  let cursor = fromId;
  while (BigInt(cursor) < end) {
    const batch = await channel.messages.fetch({ after: cursor, limit: 100, cache: false });
    if (!batch.size) break;
    const sorted = [...batch.values()].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    for (const m of sorted) {
      if (BigInt(m.id) > end) return out;
      out.push(m);
      if (out.length > MAX_MESSAGES) throw new Error(`Plus de ${MAX_MESSAGES} messages : réduisez l’intervalle.`);
    }
    cursor = sorted[sorted.length - 1].id;
  }
  return out;
}

// Messages écrits (les messages système : épinglage, arrivée d'un membre… ne sont pas exportés)
const WRITTEN = new Set([MessageType.Default, MessageType.Reply]);

/**
 * Mise en forme Discord → balises de Codex (voir frontend/src/components/messages/markup.js) :
 * *action* et **gras** restent ; le barré (~~…~~, qui gênerait le ~chuchotement~), le souligné, les spoilers et
 * les petits textes (-#) perdent leur balise ; les émojis personnalisés deviennent :nom:.
 */
const toCodexText = (text) =>
  text
    .replace(/~~([\s\S]+?)~~/g, '$1')
    .replace(/__([\s\S]+?)__/g, '$1')
    .replace(/\|\|([\s\S]+?)\|\|/g, '$1')
    .replace(/^-# +/gm, '')
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .trim();

/** Intervenant d'un message : un personnage de bot à webhooks (par son nom), ou un compte Discord. */
function speakerOf(m) {
  if (m.webhookId) return { key: `webhook:${m.author.username}`, name: m.author.username, webhook: true };
  return { key: `user:${m.author.id}`, name: m.member?.displayName || m.author.globalName || m.author.username, webhook: false };
}

/** Fichier d'export : intervenants (avec leur nombre de messages) et messages. */
function buildExport({ kind, guild, channel, fromId, toId, messages, botId }) {
  const speakers = new Map();
  const list = [];
  for (const m of messages) {
    if (!WRITTEN.has(m.type) || m.author.id === botId) continue;
    const content = toCodexText(m.cleanContent || '');
    const attachments = [...m.attachments.values()].map((a) => ({ url: a.url, name: a.name, contentType: a.contentType || null, size: a.size }));
    if (!content && !attachments.length) continue;
    const s = speakerOf(m);
    if (!speakers.has(s.key)) {
      speakers.set(s.key, { ...s, avatar: m.author.displayAvatarURL({ size: 128 }), bot: m.author.bot, count: 0 });
    }
    speakers.get(s.key).count += 1;
    list.push({ id: m.id, speaker: s.key, content, createdAt: m.createdAt.toISOString(), attachments });
  }
  return {
    codexImport: 'discord',
    version: 1,
    kind,
    exportedAt: new Date().toISOString(),
    source: { guild: guild?.name || null, channel: channel.name || null, channelId: channel.id, from: fromId, to: toId },
    speakers: [...speakers.values()].sort((a, b) => b.count - a.count),
    messages: list,
  };
}

// ---------------------------------------------------------------------------
// Bot
// ---------------------------------------------------------------------------

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });

client.once(Events.ClientReady, async (c) => {
  const body = Object.values(COMMANDS).map((cmd) => cmd.builder.toJSON());
  // Sur un serveur précis : commandes disponibles tout de suite ; sinon globales (jusqu'à une heure de propagation)
  if (GUILD_ID) await c.application.commands.set(body, GUILD_ID);
  else await c.application.commands.set(body);
  const invite = c.generateInvite({
    scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands],
    permissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
  });
  console.log(`Connecté en tant que ${c.user.tag}. Commandes enregistrées ${GUILD_ID ? `sur le serveur ${GUILD_ID}` : 'globalement'}.`);
  console.log(`Lien d'invitation sur un serveur : ${invite}`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const cmd = COMMANDS[interaction.commandName];
  if (!cmd) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const fromId = messageIdOf(interaction.options.getString('debut'));
    const toId = messageIdOf(interaction.options.getString('fin'));
    if (!fromId || !toId) throw new Error('Donnez un identifiant de message (clic droit → Copier l’identifiant du message) ou un lien de message.');
    const channel = interaction.options.getChannel('salon') || interaction.channel;
    if (!channel?.messages) throw new Error('Ce salon ne contient pas de messages lisibles.');

    const messages = await fetchRange(channel, fromId, toId);
    const data = buildExport({ kind: cmd.kind, guild: interaction.guild, channel, fromId, toId, messages, botId: client.user.id });
    if (!data.messages.length) throw new Error('Aucun message à exporter dans cet intervalle.');

    const file = new AttachmentBuilder(Buffer.from(JSON.stringify(data, null, 2)), { name: `codex-${cmd.kind}-${channel.name || channel.id}-${fromId}.json` });
    const speakers = data.speakers.map((s) => `• ${s.name}${s.webhook ? '' : ' (compte)'} : ${s.count}`).join('\n');
    const where = cmd.kind === 'roleplay' ? 'Roleplay' : 'Histoires';
    await interaction.editReply({
      content: [
        `**${data.messages.length} messages** exportés depuis <#${channel.id}>.`,
        speakers.slice(0, 1500),
        '',
        `Importez ce fichier dans Codex : page **${where}** de votre univers → **Importer depuis Discord**.`,
        'Les images jointes sont récupérées à l’import : importez dans les 24 h.',
      ].join('\n'),
      files: [file],
    });
  } catch (error) {
    const missingAccess = error?.code === 50001 || error?.code === 50013;
    await interaction.editReply({ content: `❌ ${missingAccess ? 'Le bot n’a pas accès à ce salon (Voir le salon, Lire l’historique).' : error.message}` }).catch(() => {});
    if (!error?.message || missingAccess) console.error(error);
  }
});

client.login(TOKEN);
