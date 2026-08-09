const { Bot, InlineKeyboard } = require('grammy');
const storage = require('node-persist');
const Jimp = require('jimp');
const http = require('http');

// فتح منفذ وهمي
http.createServer((req, res) => res.end("Token Lab Active!")).listen(process.env.PORT || 3000);

const MAIN_BOT_TOKEN = "8807915821:AAF8fMrMLOFtHNWIhjuzeY1Z3VxDbUl7nBc";
const ADMIN_ID = 5929009698;

(async () => {
    await storage.init({ dir: './bot_data' });
})();

const mainBot = new Bot(MAIN_BOT_TOKEN);

async function getUserData(userId) {
    return (await storage.getItem(`user_${userId}`)) || { isBanned: false, bots: [] };
}

async function setUserData(userId, data) {
    await storage.setItem(`user_${userId}`, data);
}

mainBot.command('start', async (ctx) => {
    const keyboard = new InlineKeyboard()
        .text("🎮 بدء التحكم ببوت", "start_control").row()
        .text("📋 قائمة بوتاتي", "my_bots").row();

    if (ctx.from.id === ADMIN_ID) keyboard.text("🛡️ لوحة تحكم الأدمن", "admin_panel").row();

    await ctx.reply(`مرحباً بك، هذا هو بوت التحكم الخاص بك.`, { reply_markup: keyboard, parse_mode: "Markdown" });
});

mainBot.callbackQuery('start_control', async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply("📥 أرسل توكن البوت:");
    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_TOKEN' });
});

mainBot.on('message', async (ctx) => {
    const sessionKey = `session_${ctx.from.id}`;
    const session = await storage.getItem(sessionKey);
    if (!session) return;

    if (session.state === 'WAITING_TOKEN' && ctx.message.text) {
        const token = ctx.message.text.trim();
        try {
            const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
            const botInfo = await res.json();
            if (!botInfo.ok) throw new Error();
            
            const userData = await getUserData(ctx.from.id);
            const exists = userData.bots.find(b => b.id === botInfo.result.id);
            if (!exists) {
                userData.bots.push({ token, id: botInfo.result.id, name: botInfo.result.first_name, username: botInfo.result.username });
                await setUserData(ctx.from.id, userData);
            }
            await storage.removeItem(sessionKey);
            await ctx.reply(`✅ تم تسجيل البوت بنجاح!`, { reply_markup: getBotControlKeyboard(botInfo.result.id) });
        } catch (e) {
            await ctx.reply("❌ توكن غير صحيح.");
        }
        return;
    }

    if (session.state === 'WAITING_NEW_NAME' && ctx.message.text) {
        const { botId, token } = session;
        await fetch(`https://api.telegram.org/bot${token}/setMyName?name=${encodeURIComponent(ctx.message.text.trim())}`);
        await storage.removeItem(sessionKey);
        await ctx.reply(`✅ تم تغيير الاسم.`, { reply_markup: getBotControlKeyboard(botId) });
        return;
    }

    if (session.state === 'WAITING_TARGET_USER' && ctx.message.text) {
        await storage.setItem(sessionKey, { state: 'WAITING_TARGET_MSG', botId: session.botId, token: session.token, targetUserId: ctx.message.text.trim() });
        await ctx.reply(`✉️ أرسل الآن **الرسالة أو الصورة** التي تريد توجيهها للمستخدم:`);
        return;
    }

    if (session.state === 'WAITING_TARGET_MSG') {
        const { targetUserId, botId, token } = session;
        await storage.removeItem(sessionKey);
        let response;
        try {
            if (ctx.message.text) {
                const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ chat_id: targetUserId, text: ctx.message.text })
                });
                response = await res.json();
            } else if (ctx.message.photo) {
                const photoId = ctx.message.photo[ctx.message.photo.length - 1].file_id;
                const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ chat_id: targetUserId, photo: photoId })
                });
                response = await res.json();
            }
            if (response && response.ok) {
                await ctx.reply(`✅ تم الإرسال بنجاح!`, { reply_markup: getBotControlKeyboard(botId) });
            } else {
                await ctx.reply(`❌ فشل: ${response?.description || "خطأ"}`, { reply_markup: getBotControlKeyboard(botId) });
            }
        } catch (e) { await ctx.reply("❌ حدث خطأ."); }
        return;
    }

    // تعديل معالجة الصورة لضمان الإرسال
    if (session.state === 'WAITING_PHOTO' && ctx.message.photo) {
        const { botId, token } = session;
        const photo = ctx.message.photo.pop();
        const file = await ctx.api.getFile(photo.file_id);
        const fileUrl = `https://api.telegram.org/file/bot${MAIN_BOT_TOKEN}/${file.file_path}`;
        
        await ctx.reply("⏳ جاري المعالجة...");
        const image = await Jimp.read(fileUrl);
        await image.resize(500, 500);
        const buffer = await image.getBufferAsync(Jimp.MIME_JPEG);

        const formData = new FormData();
        formData.append("photo", new Blob([buffer], { type: "image/jpeg" }), "photo.jpg");

        const res = await fetch(`https://api.telegram.org/bot${token}/setMyProfilePhoto`, { 
            method: "POST", 
            body: formData 
        });
        const result = await res.json();

        if (result.ok) {
            await storage.removeItem(sessionKey);
            await ctx.reply("🚀 تم تغيير صورة البوت بنجاح! (إذا لم تظهر، انتظر قليلاً أو افتح من متصفح الكمبيوتر)", { reply_markup: getBotControlKeyboard(botId) });
        } else {
            await ctx.reply(`❌ فشل تغيير الصورة: ${result.description}`);
        }
        return;
    }
});

function getBotControlKeyboard(botId) {
    return new InlineKeyboard()
        .text("✏️ تغيير اسم", `action_name_${botId}`).row()
        .text("🖼️ تغيير صورة", `action_photo_${botId}`).row()
        .text("✉️ إرسال لمستخدم", `action_pm_${botId}`).row();
}

mainBot.callbackQuery(/^action_name_(\d+)$/, async (ctx) => {
    const botId = Number(ctx.match[1]);
    const userData = await getUserData(ctx.from.id);
    const target = userData.bots.find(b => b.id === botId);
    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_NEW_NAME', botId, token: target.token });
    await ctx.reply("📝 أرسل الاسم الجديد:");
});

mainBot.callbackQuery(/^action_photo_(\d+)$/, async (ctx) => {
    const botId = Number(ctx.match[1]);
    const userData = await getUserData(ctx.from.id);
    const target = userData.bots.find(b => b.id === botId);
    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_PHOTO', botId, token: target.token });
    await ctx.reply("🖼️ أرسل صورة البروفايل الجديدة:");
});

mainBot.callbackQuery(/^action_pm_(\d+)$/, async (ctx) => {
    const botId = Number(ctx.match[1]);
    const userData = await getUserData(ctx.from.id);
    const target = userData.bots.find(b => b.id === botId);
    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_TARGET_USER', botId, token: target.token });
    await ctx.reply("🎯 أرسل ID المستخدم:");
});

mainBot.callbackQuery('my_bots', async (ctx) => {
    const userData = await getUserData(ctx.from.id);
    const keyboard = new InlineKeyboard();
    userData.bots.forEach(b => keyboard.text(b.name, `select_bot_${b.id}`).row());
    await ctx.reply("اختر البوت:", { reply_markup: keyboard });
});

mainBot.callbackQuery(/^select_bot_(\d+)$/, async (ctx) => {
    await ctx.reply("التحكم:", { reply_markup: getBotControlKeyboard(Number(ctx.match[1])) });
});

mainBot.start();
