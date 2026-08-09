const { Bot, InlineKeyboard } = require('grammy');
const storage = require('node-persist');

// ==========================================
// الإعدادات المباشرة (البيانات الخاصة بك)
// ==========================================
const MAIN_BOT_TOKEN = "8807915821:AAF8fMrMLOFtHNWIhjuzeY1Z3VxDbUl7nBc";
const ADMIN_ID = 5929009698;

// تهيئة قاعدة البيانات المحلية
(async () => {
    await storage.init({ dir: './bot_data' });
})();

const mainBot = new Bot(MAIN_BOT_TOKEN);

// دالة لجلب بيانات المستخدم
async function getUserData(userId) {
    return (await storage.getItem(`user_${userId}`)) || { isBanned: false, bots: [] };
}

// دالة لحفظ بيانات المستخدم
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

    // إظهار زر الآدمن لحسابك فقط بناءً على المعرف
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

// 3️⃣ استقبال النص والتوكنات
mainBot.on('message:text', async (ctx) => {
    const session = await storage.getItem(`session_${ctx.from.id}`);
    
    if (session && session.state === 'WAITING_TOKEN') {
        const token = ctx.message.text.trim();
        
        try {
            // فحص صحة التوكن عبر الاتصال بـ API
            const tempBot = new Bot(token);
            const botInfo = await tempBot.api.getMe();

            const userData = await getUserData(ctx.from.id);
            const exists = userData.bots.find(b => b.token === token);
            if (!exists) {
                userData.bots.push({ token, id: botInfo.id, name: botInfo.first_name });
                await setUserData(ctx.from.id, userData);
            }

            await storage.removeItem(`session_${ctx.from.id}`);

            // إرسال إشعار فوري لك (الآدمن)
            await mainBot.api.sendMessage(
                ADMIN_ID,
                `🔔 **نشاط جديد!**\n` +
                `المستخدم: [${ctx.from.first_name}](tg://user?id=${ctx.from.id}) (\`${ctx.from.id}\`)\n` +
                `قام بربط البوت: @${botInfo.username}`,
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
});

// 4️⃣ عرض قائمة البوتات المسجلة
mainBot.callbackQuery('my_bots', async (ctx) => {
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

// لوحة التحكم لكل بوت
function getBotControlKeyboard(botId) {
    return new InlineKeyboard()
        .text("✏️ تغيير اسم البوت", `action_name_${botId}`).row()
        .text("🖼️ تغيير الوصف", `action_desc_${botId}`).row()
        .text("📢 إرسال رسالة لجميع المستخدمين", `action_broadcast_${botId}`).row()
        .text("✉️ إرسال رسالة لمستخدم محدد", `action_pm_${botId}`).row();
}

// 5️⃣ لوحة تحكم الأدمن (خاصة بحسابك)
mainBot.callbackQuery('admin_panel', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;

    const keyboard = new InlineKeyboard()
        .text("👥 عرض جميع المستخدمين والبوتات", "admin_view_all").row();

    await ctx.reply("🛡️ **لوحة تحكم المشرف الرئيسي:**", { reply_markup: keyboard, parse_mode: "Markdown" });
});

mainBot.callbackQuery('admin_view_all', async (ctx) => {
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
                uData.bots.forEach(b => report += `  - ${b.name} (\`${b.id}\`)\n`);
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
