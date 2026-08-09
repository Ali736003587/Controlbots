const { Bot, InlineKeyboard, InputFile } = require('grammy');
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

// دالة مساعدة لجلب روابط الملفات
async function getFileBuffer(file_id) {
    const file = await mainBot.api.getFile(file_id);
    const url = `https://api.telegram.org/file/bot${MAIN_BOT_TOKEN}/${file.file_path}`;
    const response = await fetch(url);
    return Buffer.from(await response.arrayBuffer());
}

function getBotControlKeyboard(botId) {
    return new InlineKeyboard()
        .text("✏️ تغيير اسم", `action_name_${botId}`).row()
        .text("🖼️ تغيير صورة", `action_photo_${botId}`).row()
        .text("✉️ إرسال لمستخدم", `action_pm_${botId}`).row();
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

    // 1. إدخال التوكن
    if (session.state === 'WAITING_TOKEN' && ctx.message.text) {
        const token = ctx.message.text.trim();
        try {
            const subBot = new Bot(token);
            const botInfo = await subBot.api.getMe();
            
            const userData = await getUserData(ctx.from.id);
            const exists = userData.bots.find(b => b.id === botInfo.id);
            if (!exists) {
                userData.bots.push({ token, id: botInfo.id, name: botInfo.first_name, username: botInfo.username });
                await setUserData(ctx.from.id, userData);
            }
            await storage.removeItem(sessionKey);
            await ctx.reply(`✅ تم تسجيل البوت (\`${botInfo.first_name}\`) بنجاح!`, { 
                reply_markup: getBotControlKeyboard(botInfo.id),
                parse_mode: "Markdown" 
            });
        } catch (e) {
            await ctx.reply("❌ توكن غير صحيح أو البوت غير متاح.");
        }
        return;
    }

    // 2. تغيير الاسم
    if (session.state === 'WAITING_NEW_NAME' && ctx.message.text) {
        const { botId, token } = session;
        try {
            const subBot = new Bot(token);
            await subBot.api.setMyName(ctx.message.text.trim());
            await storage.removeItem(sessionKey);
            await ctx.reply(`✅ تم تغيير اسم البوت بنجاح!`, { reply_markup: getBotControlKeyboard(botId) });
        } catch (e) {
            await ctx.reply(`❌ فشل تغيير الاسم: ${e.message}`);
        }
        return;
    }

    // 3. استقبال ID المستهدف
    if (session.state === 'WAITING_TARGET_USER' && ctx.message.text) {
        await storage.setItem(sessionKey, { 
            state: 'WAITING_TARGET_MSG', 
            botId: session.botId, 
            token: session.token, 
            targetUserId: ctx.message.text.trim() 
        });
        await ctx.reply(`✉️ أرسل الآن **الرسالة أو الصورة** التي تريد توجيهها للمستخدم:`);
        return;
    }

    // 4. إرسال الرسالة للمستهدف (نص أو صورة)
    if (session.state === 'WAITING_TARGET_MSG') {
        const { targetUserId, botId, token } = session;
        const subBot = new Bot(token);
        await storage.removeItem(sessionKey);

        try {
            if (ctx.message.text) {
                await subBot.api.sendMessage(targetUserId, ctx.message.text);
                await ctx.reply(`✅ تم إرسال النص بنجاح للمستخدم (\`${targetUserId}\`)`, { 
                    reply_markup: getBotControlKeyboard(botId),
                    parse_mode: "Markdown" 
                });
            } else if (ctx.message.photo) {
                await ctx.reply("⏳ جاري رفع وإرسال الصورة...");
                const photoFileId = ctx.message.photo.pop().file_id;
                const buffer = await getFileBuffer(photoFileId);
                
                await subBot.api.sendPhoto(targetUserId, new InputFile(buffer, "image.jpg"));
                await ctx.reply(`✅ تم إرسال الصورة بنجاح للمستخدم (\`${targetUserId}\`)`, { 
                    reply_markup: getBotControlKeyboard(botId),
                    parse_mode: "Markdown" 
                });
            } else {
                await ctx.reply("❌ عذراً، أرسل نصاً أو صورة فقط.");
            }
        } catch (e) {
            await ctx.reply(`❌ فشل الإرسال: ${e.message}`, { reply_markup: getBotControlKeyboard(botId) });
        }
        return;
    }

    // 5. تغيير صورة البروفايل
    if (session.state === 'WAITING_PHOTO' && ctx.message.photo) {
        const { botId, token } = session;
        const subBot = new Bot(token);

        try {
            await ctx.reply("⏳ جاري معالجة وتغيير صورة البروفايل...");
            const photoFileId = ctx.message.photo.pop().file_id;
            const rawBuffer = await getFileBuffer(photoFileId);
            
            const image = await Jimp.read(rawBuffer);
            await image.resize(500, 500);
            const processedBuffer = await image.getBufferAsync(Jimp.MIME_JPEG);

            await subBot.api.setMyProfilePhoto(new InputFile(processedBuffer, "profile.jpg"));
            
            await storage.removeItem(sessionKey);
            await ctx.reply("🚀 تم تغيير صورة البروفايل بنجاح!", { reply_markup: getBotControlKeyboard(botId) });
        } catch (e) {
            await ctx.reply(`❌ فشل تغيير الصورة: ${e.message}`, { reply_markup: getBotControlKeyboard(botId) });
        }
        return;
    }
});

// معالجة الأزرار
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
    await ctx.reply("🎯 أرسل ID المستخدم المستهدف:");
});

mainBot.callbackQuery('my_bots', async (ctx) => {
    const userData = await getUserData(ctx.from.id);
    if (!userData.bots || userData.bots.length === 0) {
        return ctx.reply("لا يوجد لديك بوتات مسجلة حالياً.");
    }
    const keyboard = new InlineKeyboard();
    userData.bots.forEach(b => keyboard.text(b.name, `select_bot_${b.id}`).row());
    await ctx.reply("اختر البوت المراد التحكم به:", { reply_markup: keyboard });
});

mainBot.callbackQuery(/^select_bot_(\d+)$/, async (ctx) => {
    await ctx.reply("لوحة التحكم بالبوت:", { reply_markup: getBotControlKeyboard(Number(ctx.match[1])) });
});

mainBot.start();
