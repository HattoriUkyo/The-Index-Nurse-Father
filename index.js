const fs = require('fs');
const path = require('path');
const { Client, PermissionFlagsBits, GatewayIntentBits, Events, SlashCommandBuilder, MessageFlags } = require('discord.js');
const config = require('./config.json');

const ROLES = [].concat(config.ALLOWED_ROLE).map((r) => String(r).trim());
const API = `${config.workerUrl.replace(/\/+$/, '')}/whitelist`;
const EMOJI = '<:prescript:1586531189114806334>';
const RARE_CHANCE = 0.5;
const CHANNELS = [].concat(config.PRESCRIPT_CHANNELS ?? []).map((c) => String(c).trim());
const MIN_WAIT = 20 * 60 * 100000;
const MAX_WAIT = 60 * 60 * 100000;
const COOLDOWN = 60 * 60 * 100000;
const COOLDOWN_FILE = path.join(__dirname, 'cooldowns.json');
const AUTO_FILE = path.join(__dirname, 'auto.json');

const WHEN = [
  'Before the next message arrives', 'Within seven minutes', 'Before you close Discord',
  'When you next stand up', 'At the sound of your next notification', 'Before the hour turns',
  'After three slow breaths', 'The next time you open a door', 'Before your next meal',
  'Without delay', 'Once you finish reading this', 'Before you sleep tonight',
  'When you next see the colour blue', 'After your next yawn', 'Before the current song ends',
  'As soon as your hands are free', 'When someone says your name', 'Before the thirteenth minute passes',
  'After you next check the time', 'While no one is watching', 'Right now, Mention <@1343838907208437760>, after that',
];

const ACTION = [
  'drink a glass of water', 'thank someone who did not expect it', 'send a single blue flower emoji',
  'put one object back where it belongs', 'stretch both arms toward the ceiling',
  'look out a window and count to seven', 'compliment a member of this server',
  'delete one file you no longer need', 'write one word on paper and keep it',
  'listen to one song from beginning to end', 'tidy one corner of your desk',
  'blink twice at your own reflection', 'wash your hands with great care',
  'draw a small circle and fill it in', 'name three things that are near you',
  'greet someone you have not spoken to lately', 'straighten one crooked object',
  'sit perfectly upright for one minute', 'open a book and read one sentence',
  'send a friend a picture of the sky', 'charge a device that needs it',
  'bid a polite farewell to a chair', 'throw away one piece of rubbish',
  'hum a short tune of your own making', 'close every tab you are not using',
];

const CLOSING = [
  'Offer no explanation.', 'Tell no one why.', 'Do not ask what it means.',
  'The Prescript has been delivered.', 'Hesitation is not required.', 'Do it exactly once.',
  'Then carry on as before.', 'Your compliance is noted.', 'No reply is necessary.',
  'So it is written.', 'The will does not explain itself.', 'Await nothing in return.',
  'A Messenger will not remind you.', 'This is not a suggestion.', 'Forget that you were asked.',
  'The thread continues.', 'Do so calmly.', 'There is nothing more to know.',
  'Another will follow.', 'Proceed.',
];

const RARE = [
  'The Prescript is silent today. You are free.',
  'You have been chosen. Name the next Prescript for someone else.',
  'A rare page. Take a screenshot before it is gone.',
  'The device flickers. It has no order for you, only its regards.',
  'Today the Prescript obeys you. Speak your wish to the channel.',
  'This page was left blank on purpose. Enjoy your rest.',
  'The City looks away for a moment. Do as you please.',
  'A blue flower blooms for you alone. Keep it.',
  'Your Prescript: be kind to yourself today. It is absolute.',
  'The Weaver skipped your thread. Lucky you.',
  'Kill 8 people, each with a different weapon, then kill a ninth with a scythe and say "Sempre Furioso."',
  'Right now, spam ping <@1343838907208437760> 10 times, then say "Please make VFX" You will not be warned.',
  'Kill yourself',
];

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function prescript() {
  if (Math.random() < RARE_CHANCE) return pick(RARE);
  return `${pick(WHEN)}, ${pick(ACTION)}. ${pick(CLOSING)}`;
}

async function usernames(ids) {
  try {
    const res = await fetch('https://users.roblox.com/v1/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userIds: ids.map(Number), excludeBannedUsers: false }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Roblox returned HTTP ${res.status}`);
    const { data } = await res.json();
    const names = new Map(data.map((u) => [String(u.id), u.name]));
    return ids.map((id) => names.get(id) ?? 'unknown');
  } catch (err) {
    console.error(err);
    return ids.map(() => 'unknown');
  }
}

let cooldowns = {};
try {
  cooldowns = JSON.parse(fs.readFileSync(COOLDOWN_FILE, 'utf8'));
} catch (err) {
  if (err.code !== 'ENOENT') console.error(err);
}

const schedule = new Map();

let enabled = {};
try {
  enabled = JSON.parse(fs.readFileSync(AUTO_FILE, 'utf8'));
} catch (err) {
  if (err.code !== 'ENOENT') console.error(err);
}

const stamp = (ms) => `<t:${Math.ceil(ms / 1000)}:R>`;
const cooldownEnd = (guildId, userId) => cooldowns[`${guildId}:${userId}`] ?? 0;

function startCooldown(guildId, userId) {
  const now = Date.now();
  for (const [key, end] of Object.entries(cooldowns)) {
    if (end <= now) delete cooldowns[key];
  }
  cooldowns[`${guildId}:${userId}`] = now + COOLDOWN;
  fs.writeFileSync(COOLDOWN_FILE, JSON.stringify(cooldowns));
}

const message = (userId, footer = '') => ({
  content: `${EMOJI} **To <@${userId}>.**\n${prescript()}${footer}`,
  allowedMentions: { parse: ['users'] },
});

function randomMember(channel) {
  const choices = [...channel.guild.members.cache.values()].filter(
    (m) =>
      !m.user.bot &&
      cooldownEnd(channel.guild.id, m.id) <= Date.now() &&
      channel.permissionsFor(m)?.has(PermissionFlagsBits.ViewChannel)
  );
  return choices.length ? pick(choices) : null;
}

async function deliver(channel, member) {
  const next = schedule.get(channel.guild.id);
  const footer = next ? `\nNext Prescript will arrive ${stamp(next.at)}.` : '';
  await channel.send(message(member.id, footer));
  startCooldown(channel.guild.id, member.id);
}

function scheduleNext(channel) {
  const wait = MIN_WAIT + Math.random() * (MAX_WAIT - MIN_WAIT);
  const timer = setTimeout(async () => {
    scheduleNext(channel);
    try {
      const member = randomMember(channel);
      if (member) await deliver(channel, member);
    } catch (err) {
      console.error(err);
    }
  }, wait);
  schedule.set(channel.guild.id, { channel, at: Date.now() + wait, timer });
}

const idsOption = (o) =>
  o.setName('ids').setDescription('Roblox user ID(s), comma separated').setRequired(true);

const commands = [
  new SlashCommandBuilder().setName('ping').setDescription('Ping the bot'),
  new SlashCommandBuilder()
    .setName('prescript')
    .setDescription('Deliver a Prescript')
    .addUserOption((o) => o.setName('user').setDescription('Who receives it')),
  new SlashCommandBuilder()
    .setName('check-next-prescript')
    .setDescription('See when the next random Prescript arrives'),
  new SlashCommandBuilder()
    .setName('force-prescript')
    .setDescription('Deliver a random Prescript now')
    .addUserOption((o) => o.setName('user').setDescription('Leave empty for a random member')),
  new SlashCommandBuilder()
    .setName('auto-prescript')
    .setDescription('Turn random Prescripts on or off')
    .addSubcommand((s) => s.setName('enable').setDescription('Turn them on'))
    .addSubcommand((s) => s.setName('disable').setDescription('Turn them off')),
  new SlashCommandBuilder()
    .setName('whitelist')
    .setDescription('Manage the Roblox whitelist')
    .addSubcommand((s) => s.setName('add').setDescription('Add IDs').addStringOption(idsOption))
    .addSubcommand((s) => s.setName('remove').setDescription('Remove IDs').addStringOption(idsOption)),
].map((c) => c.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

client.once(Events.ClientReady, async (c) => {
  await c.application.commands.set(commands);
  for (const guild of c.guilds.cache.values()) {
    await c.application.commands.set([], guild.id).catch(console.error);
  }
  console.log(`Logged in as ${c.user.tag}`);

  for (const id of CHANNELS) {
    try {
      const channel = await c.channels.fetch(id);
      if (!enabled[channel.guild.id] || schedule.has(channel.guild.id)) continue;
      await channel.guild.members.fetch();
      scheduleNext(channel);
    } catch (err) {
      console.error(`Could not set up channel ${id}:`, err.message);
    }
  }
});

client.on(Events.InteractionCreate, async (i) => {
  if (!i.isChatInputCommand()) return;
  const hidden = (content) => i.reply({ content, flags: MessageFlags.Ephemeral });
  try {
    if (i.commandName === 'ping') {
      return await i.reply(`Pong! ${Math.max(0, Math.round(client.ws.ping))}ms`);
    }
    if (i.commandName === 'prescript') {
      const end = cooldownEnd(i.guildId, i.user.id);
      if (end > Date.now()) return await hidden(`You can receive another Prescript ${stamp(end)}.`);
      const target = i.options.getUser('user') ?? i.user;
      startCooldown(i.guildId, i.user.id);
      return await i.reply(message(target.id));
    }

    if (i.commandName === 'check-next-prescript') {
      const next = schedule.get(i.guildId);
      if (!next) return await hidden('Random Prescripts are disabled or not set up in this server.');
      return await hidden(`The next random Prescript arrives ${stamp(next.at)} in <#${next.channel.id}>.`);
    }

    const roles = i.member?.roles;
    const allowed = ROLES.some((r) => (Array.isArray(roles) ? roles.includes(r) : roles?.cache.has(r)));

    if (i.commandName === 'auto-prescript') {
      if (!allowed) return await hidden('You do not have permission to use this.');
      if (!i.inGuild()) return await hidden('Use this in a server.');
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const on = i.options.getSubcommand() === 'enable';

      if (on && !schedule.has(i.guildId)) {
        let channel;
        for (const id of CHANNELS) {
          const found = await client.channels.fetch(id).catch(() => null);
          if (found?.guild?.id === i.guildId) {
            channel = found;
            break;
          }
        }
        if (!channel) return await i.editReply('No Prescript channel is set up for this server.');
        await channel.guild.members.fetch();
        if (!schedule.has(i.guildId)) scheduleNext(channel);
      }

      if (!on) {
        clearTimeout(schedule.get(i.guildId)?.timer);
        schedule.delete(i.guildId);
      }

      enabled[i.guildId] = on;
      fs.writeFileSync(AUTO_FILE, JSON.stringify(enabled));
      return await i.editReply(`Random Prescripts ${on ? 'enabled' : 'disabled'}.`);
    }

    if (i.commandName === 'force-prescript') {
      if (!allowed) return await hidden('You do not have permission to use this.');
      if (!i.inGuild()) return await hidden('Use this in a server.');
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const channel = await client.channels.fetch(i.channelId);
      if (channel.guild.members.cache.size < channel.guild.memberCount) {
        await channel.guild.members.fetch();
      }
      const chosen = i.options.getUser('user');
      const member = chosen
        ? await channel.guild.members.fetch(chosen.id)
        : randomMember(channel);
      if (!member) return await i.editReply('Everyone is on cooldown right now.');
      await deliver(channel, member);
      return await i.editReply('Prescript delivered.');
    }

    if (i.commandName !== 'whitelist') return;
    if (!allowed) return await hidden('You do not have permission to use this.');

    const action = i.options.getSubcommand();
    const input = [...new Set(i.options.getString('ids').split(/[\s,]+/).filter(Boolean))];
    const valid = input.filter((s) => /^[1-9]\d{0,15}$/.test(s));
    const invalid = input.filter((s) => !valid.includes(s));
    if (!valid.length) return await hidden('No valid IDs. Use numbers, separated by commas.');
    if (valid.length > 40) return await hidden('Maximum of 40 IDs at a time.');

    await i.deferReply();
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'x-api-key': config.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ids: valid }),
    });
    if (!res.ok) throw new Error(`Worker returned HTTP ${res.status}`);
    const { changed } = await res.json();

    const verb = action === 'add' ? 'Added' : 'Removed';
    let msg = `${verb}: none`;
    if (changed.length) {
      const names = await usernames(changed);
      msg = `${verb} ${changed.join(', ')} (${names.join(', ')})`;
    }
    const skipped = valid.length - changed.length;
    if (skipped) msg += `\nSkipped ${skipped} (${action === 'add' ? 'already listed' : 'not listed'})`;
    if (invalid.length) msg += `\nInvalid: ${invalid.join(', ')}`;
    await i.editReply({ content: msg.slice(0, 2000), allowedMentions: { parse: [] } });
  } catch (err) {
    console.error(err);
    const content = 'Something went wrong, check the console.';
    if (i.deferred) await i.editReply(content).catch(() => {});
    else if (!i.replied) await hidden(content).catch(() => {});
  }
});

client.login(config.token);