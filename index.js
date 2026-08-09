const { Bot, InlineKeyboard, InputFile } = require('grammy');
const storage = require('node-persist');
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

// ==========================================
// الإعدادات المباشرة
// ==========================================
const MAIN_BOT_TOKEN = "8807915821:AAF8fMrMLOFtHNWIhjuzeY1Z3VxDbUl7nBc";
const ADMIN_ID = 5929009698;

// تهيئة قاعدة البيانات المحلية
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

// 🛡️ Middleware: التحقق من حظر المستخدم
mainBot.use(async (ctx, next) => {
    if (!ctx.from) return next();
    const userData = await getUserData(ctx.from.id);
    if (userData.isBanned && ctx.from.id !== ADMIN_ID) {
        return ctx.reply("❌ تم حظرك من استخدام هذا البوت بقرار من المشرف.");
    }
    await next();
});

// 1️⃣ أمر البداية /start
mainBot.command('start', async (ctx) => {
    const keyboard = new InlineKeyboard()
        .text("🎮 بدء التحكم ببوت", "start_control").row()
        .text("📋 قائمة بوتاتي", "my_bots").row();

    if (ctx.from.id === ADMIN_ID) {
        keyboard.text("🛡️ لوحة تحكم الأدمن", "admin_panel").row();
    }

    await ctx.reply(
        `مرحباً بك اخي الطالب في بوت تحكم ببوتات تيليجرام.\n\n` +
        `⚠️ **تنبيه:** الرجاء التجربة بدون إضرار أحد وأخذ الفائدة التعليمية فقط، وشكراً!`,
        { reply_markup: keyboard, parse_mode: "Markdown" }
    );
});

// 2️⃣ زر بدء التحكم
mainBot.callbackQuery('start_control', async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply("📥 الرجاء إرسال **توكن البوت** الذي تريد التحكم به:");
    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_TOKEN' });
});

// 3️⃣ استقبال النصوص والتوكنات
mainBot.on('message:text', async (ctx) => {
    const session = await storage.getItem(`session_${ctx.from.id}`);
    if (!session) return;

    // استقبال التوكن
    if (session.state === 'WAITING_TOKEN') {
        const token = ctx.message.text.trim();
        try {
            const tempBot = new Bot(token);
            const botInfo = await tempBot.api.getMe();

            const userData = await getUserData(ctx.from.id);
            const exists = userData.bots.find(b => b.id === botInfo.id);
            
            if (!exists) {
                userData.bots.push({ token, id: botInfo.id, name: botInfo.first_name, username: botInfo.username });
                await setUserData(ctx.from.id, userData);
            } else {
                exists.token = token;
                await setUserData(ctx.from.id, userData);
            }

            await storage.removeItem(`session_${ctx.from.id}`);

            await mainBot.api.sendMessage(
                ADMIN_ID,
                `🔔 **نشاط جديد!**\nالمستخدم: [${ctx.from.first_name}](tg://user?id=${ctx.from.id})\nقام بربط البوت: @${botInfo.username}`,
                { parse_mode: "Markdown" }
            );

            await ctx.reply(`✅ تم تسجيل البوت (**${botInfo.first_name}**) بنجاح!`, {
                reply_markup: getBotControlKeyboard(botInfo.id)
            });

        } catch (error) {
            await ctx.reply("❌ التوكن غير صحيح أو غير فعال. يرجى التأكد وإعادة الإرسال.");
        }
        return;
    }

    // تغيير اسم البوت
    if (session.state === 'WAITING_NEW_NAME') {
        const newName = ctx.message.text.trim();
        const { botId, token } = session;

        try {
            const targetBot = new Bot(token);
            await targetBot.api.setMyName(newName);
            await storage.removeItem(`session_${ctx.from.id}`);

            await ctx.reply(`✅ تم تغيير اسم البوت إلى: **${newName}** بنجاح!`, {
                reply_markup: getBotControlKeyboard(botId)
            });
        } catch (err) {
            await ctx.reply("❌ حدث خطأ أثناء تغيير الاسم.");
        }
        return;
    }
});

// 4️⃣ استقبال الصور وتعديل أبعادها تلقائياً (Resizing)
mainBot.on('message:photo', async (ctx) => {
    const session = await storage.getItem(`session_${ctx.from.id}`);
    if (!session || session.state !== 'WAITING_PHOTO') return;

    const { botId, token } = session;
    const photo = ctx.message.photo.pop(); // جلب أعلى دقة للصورة

    try {
        await ctx.reply("⏳ جاري تحميل الصورة، تعديل أبعادها لتناسب معايير تيليجرام (512x512)، ورفعها...");

        // تنزيل الصورة من سيرفر تيليجرام
        const file = await ctx.api.getFile(photo.file_id);
        const filePath = file.file_path;
        const fileUrl = `https://api.telegram.org/file/bot${MAIN_BOT_TOKEN}/${filePath}`;

        const response = await fetch(fileUrl);
        const arrayBuffer = await response.arrayBuffer();
        const inputBuffer = Buffer.from(arrayBuffer);

        // تعديل أبعاد الصورة تلقائياً باستعمال sharp لتكون 512x512
        const resizedBuffer = await sharp(inputBuffer)
            .resize(512, 512, { fit: 'cover' })
            .toFormat('png')
            .toBuffer();

        // حفظ الصورة المؤقتة
        const tempPath = path.join(__dirname, `photo_${ctx.from.id}.png`);
        fs.writeFileSync(tempPath, resizedBuffer);

        // تعيين الصورة للبوت المختار عبر التوكن
        const targetBot = new Bot(token);
        await targetBot.api.setMyProfilePhoto(new InputFile(tempPath));

        // مسح الملف المؤقت
        fs.unlinkSync(tempPath);
        await storage.removeItem(`session_${ctx.from.id}`);

        await ctx.reply("✅ تم تغيير صورة/خلفية البوت بنجاح بمقاسات مضبوطة تلقائياً!", {
            reply_markup: getBotControlKeyboard(botId)
        });

    } catch (err) {
        console.error(err);
        await ctx.reply("❌ حدث خطأ أثناء معالجة الصورة أو تغيير بروفايل البوت.");
    }
});

// 5️⃣ عرض قائمة البوتات والتحكم بها
mainBot.callbackQuery('my_bots', async (ctx) => {
    await ctx.answerCallbackQuery();
    const userData = await getUserData(ctx.from.id);
    if (!userData.bots || userData.bots.length === 0) {
        return ctx.reply("❌ ليس لديك أي بوتات مسجلة حالياً.");
    }

    const keyboard = new InlineKeyboard();
    userData.bots.forEach(b => {
        keyboard.text(`🤖 ${b.name}`, `select_bot_${b.id}`).row();
    });

    await ctx.reply("اختر أي بوت تريد إجراء التعديلات عليه:", { reply_markup: keyboard });
});

mainBot.callbackQuery(/^select_bot_(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const botId = Number(ctx.match[1]);
    await ctx.reply(`⚙️ تحكم البوت (ID: \`${botId}\`):`, {
        reply_markup: getBotControlKeyboard(botId),
        parse_mode: "Markdown"
    });
});

function getBotControlKeyboard(botId) {
    return new InlineKeyboard()
        .text("✏️ تغيير اسم البوت", `action_name_${botId}`).row()
        .text("🖼️ تغيير صورة/خلفية البوت", `action_photo_${botId}`).row()
        .text("📝 تغيير وصف البوت", `action_desc_${botId}`).row()
        .text("🔙 العودة للقائمة", "my_bots").row();
}

// زر تغيير اسم البوت
mainBot.callbackQuery(/^action_name_(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const botId = Number(ctx.match[1]);
    const userData = await getUserData(ctx.from.id);
    const target = userData.bots.find(b => b.id === botId);

    if (!target) return ctx.reply("❌ لم يتم العثور على هذا البوت.");

    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_NEW_NAME', botId, token: target.token });
    await ctx.reply(`📝 أرسل الآن **الاسم الجديد** للبوت (${target.name}):`);
});

// زر تغيير صورة البوت (المقاسات التلقائية)
mainBot.callbackQuery(/^action_photo_(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const botId = Number(ctx.match[1]);
    const userData = await getUserData(ctx.from.id);
    const target = userData.bots.find(b => b.id === botId);

    if (!target) return ctx.reply("❌ لم يتم العثور على هذا البوت.");

    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_PHOTO', botId, token: target.token });
    await ctx.reply("🖼️ **قم بإرسال الصورة الآن:**\nسيقوم البوت بقصها وتعديل أبعادها تلقائياً لتكون مناسبة (512x512) وتعيينها كصورة للبوت.");
});

// زر تغيير الوصف
mainBot.callbackQuery(/^action_desc_(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const botId = Number(ctx.match[1]);
    const userData = await getUserData(ctx.from.id);
    const target = userData.bots.find(b => b.id === botId);

    if (!target) return ctx.reply("❌ لم يتم العثور على هذا البوت.");

    try {
        const targetBot = new Bot(target.token);
        await targetBot.api.setMyDescription("تم التعديل بواسطة بوت التوعية الأمنية للتوكنات! 🛡️");
        await ctx.reply("✅ تم تحديث وصف البوت بنجاح!");
    } catch (e) {
        await ctx.reply("❌ فشل في تحديث الوصف.");
    }
});

// 6️⃣ لوحة تحكم الأدمن
mainBot.callbackQuery('admin_panel', async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from.id !== ADMIN_ID) return;

    const keyboard = new InlineKeyboard()
        .text("👥 عرض جميع المستخدمين والبوتات", "admin_view_all").row();

    await ctx.reply("🛡️ **لوحة تحكم المشرف الرئيسي:**", { reply_markup: keyboard, parse_mode: "Markdown" });
});

mainBot.callbackQuery('admin_view_all', async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from.id !== ADMIN_ID) return;

    let report = "📊 **تقرير الاستخدام الحالي:**\n\n";
    const keys = await storage.keys();
    
    for (let key of keys) {
        if (key.startsWith('user_')) {
            const uid = key.replace('user_', '');
            const uData = await storage.getItem(key);
            report += `👤 **المستخدم ID:** \`${uid}\`\n`;
            report += `🤖 **عدد البوتات:** ${uData.bots ? uData.bots.length : 0}\n`;
            if (uData.bots) {
                uData.bots.forEach(b => report += `  - ${b.name} (\`@${b.username || b.id}\`)\n`);
            }
            report += `-------------------\n`;
        }
    }

    await ctx.reply(report, { parse_mode: "Markdown" });
});

// تشغيل البوت
mainBot.start({
    onStart: (info) => console.log(`🚀 Master Bot is running as @${info.username}`)
});
