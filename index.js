const { Bot, InlineKeyboard } = require('grammy');
const storage = require('node-persist');
const Jimp = require('jimp');
const http = require('http');

http.createServer((req, res) => res.end("Token Lab Active!")).listen(process.env.PORT || 3000);

const MAIN_BOT_TOKEN = "8807915821:AAF8fMrMLOFtHNWIhjuzeY1Z3VxDbUl7nBc";
const ADMIN_ID = 5929009698;

(async () => { await storage.init({ dir: './bot_data' }); })();

const mainBot = new Bot(MAIN_BOT_TOKEN);

async function getUserData(userId) { return (await storage.getItem(`user_${userId}`)) || { isBanned: false, bots: [] }; }
async function setUserData(userId, data) { await storage.setItem(`user_${userId}`, data); }

// دالة مساعدة لتحميل ملف كـ Buffer
async function getFileBuffer(file_id) {
    const file = await mainBot.api.getFile(file_id);
    const url = `https://api.telegram.org/file/bot${MAIN_BOT_TOKEN}/${file.file_path}`;
    const response = await fetch(url);
    return Buffer.from(await response.arrayBuffer());
}

mainBot.command('start', async (ctx) => {
    const keyboard = new InlineKeyboard()
        .text("🎮 بدء التحكم", "start_control").row()
        .text("📋 بوتاتي", "my_bots").row();
    await ctx.reply(`أهلاً بك.`, { reply_markup: keyboard });
});

mainBot.on('message', async (ctx) => {
    const sessionKey = `session_${ctx.from.id}`;
    const session = await storage.getItem(sessionKey);
    if (!session) return;

    // 1. تسجيل التوكن
    if (session.state === 'WAITING_TOKEN' && ctx.message.text) {
        const token = ctx.message.text.trim();
        try {
            const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
            const botInfo = await res.json();
            if (!botInfo.ok) throw new Error();
            const userData = await getUserData(ctx.from.id);
            userData.bots.push({ token, id: botInfo.result.id, name: botInfo.result.first_name });
            await setUserData(ctx.from.id, userData);
            await storage.removeItem(sessionKey);
            await ctx.reply(`✅ تم تسجيل: ${botInfo.result.first_name}`, { reply_markup: getBotControlKeyboard(botInfo.result.id) });
        } catch (e) { await ctx.reply("❌ توكن غير صحيح."); }
        return;
    }

    // 2. إرسال صورة لمستخدم
    if (session.state === 'WAITING_TARGET_MSG' && ctx.message.photo) {
        const { targetUserId, token, botId } = session;
        await ctx.reply("⏳ جاري المعالجة والإرسال...");
        const buffer = await getFileBuffer(ctx.message.photo.pop().file_id);
        
        const formData = new FormData();
        formData.append("chat_id", targetUserId);
        formData.append("photo", new Blob([buffer]), "image.jpg");

        const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: "POST", body: formData });
        const result = await res.json();
        
        await storage.removeItem(sessionKey);
        await ctx.reply(result.ok ? "✅ تم الإرسال!" : `❌ فشل: ${result.description}`, { reply_markup: getBotControlKeyboard(botId) });
        return;
    }

    // 3. تغيير صورة البروفايل
    if (session.state === 'WAITING_PHOTO' && ctx.message.photo) {
        const { botId, token } = session;
        await ctx.reply("⏳ جاري التعديل...");
        const rawBuffer = await getFileBuffer(ctx.message.photo.pop().file_id);
        const image = await Jimp.read(rawBuffer);
        await image.resize(500, 500);
        const buffer = await image.getBufferAsync(Jimp.MIME_JPEG);

        const formData = new FormData();
        formData.append("photo", new Blob([buffer], { type: "image/jpeg" }), "photo.jpg");

        const res = await fetch(`https://api.telegram.org/bot${token}/setMyProfilePhoto`, { method: "POST", body: formData });
        const result = await res.json();

        await storage.removeItem(sessionKey);
        await ctx.reply(result.ok ? "🚀 تم التغيير!" : `❌ فشل: ${result.description}`, { reply_markup: getBotControlKeyboard(botId) });
        return;
    }
});

// دوال الكيبورد والأكشن
function getBotControlKeyboard(botId) {
    return new InlineKeyboard()
        .text("🖼️ تغيير صورة", `action_photo_${botId}`).row()
        .text("✉️ إرسال صورة لمستخدم", `action_pm_${botId}`).row();
}

mainBot.callbackQuery(/^action_photo_(\d+)$/, async (ctx) => {
    const botId = Number(ctx.match[1]);
    const u = await getUserData(ctx.from.id);
    const t = u.bots.find(b => b.id === botId);
    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_PHOTO', botId, token: t.token });
    await ctx.reply("🖼️ أرسل الصورة الجديدة للبروفايل:");
});

mainBot.callbackQuery(/^action_pm_(\d+)$/, async (ctx) => {
    const botId = Number(ctx.match[1]);
    const u = await getUserData(ctx.from.id);
    const t = u.bots.find(b => b.id === botId);
    await ctx.reply("🎯 أرسل ID المستخدم:");
    // هنا قمت بتبسيط الخطوات بانتظار الـ ID ثم الصورة
    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_TARGET_USER', botId, token: t.token });
});

// معالجة طلب الـ ID للمستخدم
mainBot.on('message', async (ctx) => {
    const s = await storage.getItem(`session_${ctx.from.id}`);
    if (s && s.state === 'WAITING_TARGET_USER' && ctx.message.text) {
        await storage.setItem(`session_${ctx.from.id}`, { ...s, state: 'WAITING_TARGET_MSG', targetUserId: ctx.message.text.trim() });
        await ctx.reply("✉️ الآن أرسل الصورة التي تريد إرسالها لهذا المستخدم:");
    }
});

mainBot.start();
