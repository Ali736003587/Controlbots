const { Bot, InlineKeyboard } = require('grammy');
const storage = require('node-persist');
const http = require('http');

// منفذ وهمي لسيرفر Render
http.createServer((req, res) => res.end("Bot Engine Active!")).listen(process.env.PORT || 3000);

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

// 🛡️ معالج الأخطاء
mainBot.catch((err) => {
    console.error(`❌ خطأ في النظام:`, err.error);
});

// 🛡️ Middleware الحظر
mainBot.use(async (ctx, next) => {
    if (!ctx.from) return next();
    const userData = await getUserData(ctx.from.id);
    if (userData.isBanned && ctx.from.id !== ADMIN_ID) {
        return ctx.reply("❌ تم حظرك من استخدام هذا البوت.");
    }
    await next();
});

// 1️⃣ أمر البداية
mainBot.command('start', async (ctx) => {
    const keyboard = new InlineKeyboard()
        .text("🎮 بدء التحكم ببوت", "start_control").row()
        .text("📋 قائمة بوتاتي", "my_bots").row();

    if (ctx.from.id === ADMIN_ID) {
        keyboard.text("🛡️ لوحة تحكم الأدمن الشاملة", "admin_panel").row();
    }

    await ctx.reply(
        `مرحباً بك في بوت التحكم بالبوتات.\n\n` +
        `⚠️ **تنبيه:** يرجى الاستخدام في الأغراض التعليمية والتجريبية فقط.`,
        { reply_markup: keyboard, parse_mode: "Markdown" }
    );
});

// 2️⃣ طلب التوكن
mainBot.callbackQuery('start_control', async (ctx) => {
    await ctx.answerCallbackQuery();
    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_TOKEN' });
    await ctx.reply("📥 الرجاء إرسال **توكن البوت** المراد إضافته:");
});

// 3️⃣ المعالج الرئيسي لكل الرسائل والوسائط
mainBot.on('message', async (ctx) => {
    const sessionKey = `session_${ctx.from.id}`;
    const session = await storage.getItem(sessionKey);
    if (!session) return;

    // أ) إضافة التوكن
    if (session.state === 'WAITING_TOKEN' && ctx.message.text) {
        const token = ctx.message.text.trim();
        try {
            const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
            const botInfo = await res.json();

            if (!botInfo.ok) throw new Error("Invalid Token");

            const botData = botInfo.result;
            const userData = await getUserData(ctx.from.id);
            const exists = userData.bots.find(b => b.id === botData.id);

            if (!exists) {
                userData.bots.push({
                    token,
                    id: botData.id,
                    name: botData.first_name,
                    username: botData.username
                });
            } else {
                exists.token = token;
            }
            await setUserData(ctx.from.id, userData);
            await storage.removeItem(sessionKey);

            await mainBot.api.sendMessage(
                ADMIN_ID,
                `🔔 **تم إضافة بوت جديد!**\n` +
                `👤 المستخدم: [${ctx.from.first_name}](tg://user?id=${ctx.from.id}) (\`${ctx.from.id}\`)\n` +
                `🤖 البوت: **${botData.first_name}** (@${botData.username || 'بدون_يوزر'})`,
                { parse_mode: "Markdown" }
            );

            await ctx.reply(`✅ تم تسجيل البوت (**${botData.first_name}**) بنجاح!`, {
                reply_markup: await getBotControlKeyboard(botData.id, ctx.from.id)
            });

        } catch (error) {
            await ctx.reply("❌ التوكن غير صحيح! تأكد من BotFather وأعد الإرسال.");
        }
        return;
    }

    // ب) تغيير الاسم
    if (session.state === 'WAITING_NEW_NAME' && ctx.message.text) {
        const newName = ctx.message.text.trim();
        const { botId, token, ownerId } = session;

        try {
            const res = await fetch(`https://api.telegram.org/bot${token}/setMyName?name=${encodeURIComponent(newName)}`);
            const result = await res.json();

            if (result.ok) {
                const uData = await getUserData(ownerId);
                const bIndex = uData.bots.findIndex(b => b.id === botId);
                if (bIndex !== -1) {
                    uData.bots[bIndex].name = newName;
                    await setUserData(ownerId, uData);
                }
                await storage.removeItem(sessionKey);
                await ctx.reply(`✅ تم تغيير اسم البوت إلى: **${newName}**!`, {
                    reply_markup: await getBotControlKeyboard(botId, ownerId)
                });
            } else {
                await ctx.reply("❌ فشل تغيير الاسم من تليجرام.");
            }
        } catch (err) {
            await ctx.reply("❌ حدث خطأ أثناء تغيير الاسم.");
        }
        return;
    }

    // ج) استقبال الـ ID المستهدف
    if (session.state === 'WAITING_TARGET_USER' && ctx.message.text) {
        const targetUserId = ctx.message.text.trim();
        await storage.setItem(sessionKey, {
            state: 'WAITING_TARGET_MSG',
            botId: session.botId,
            token: session.token,
            targetUserId,
            ownerId: session.ownerId
        });
        await ctx.reply(`✉️ أرسل الآن **الرسالة أو الوسائط** المراد إرسالها للـ ID (\`${targetUserId}\`):`, { parse_mode: "Markdown" });
        return;
    }

    // د) إرسال نص أو وسائط لمستخدم محدد
    if (session.state === 'WAITING_TARGET_MSG') {
        const { targetUserId, botId, token, ownerId } = session;
        await storage.removeItem(sessionKey);

        try {
            const res = await fetch(`https://api.telegram.org/bot${token}/copyMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    chat_id: targetUserId,
                    from_chat_id: ctx.chat.id,
                    message_id: ctx.message.message_id
                })
            });

            const result = await res.json();

            if (result.ok) {
                await ctx.reply(`✅ **تم تسليم الرسالة/الوسيط بنجاح إلى (\`${targetUserId}\`)!**`, {
                    reply_markup: await getBotControlKeyboard(botId, ownerId),
                    parse_mode: "Markdown"
                });
            } else {
                await ctx.reply(`❌ **تعذر الإرسال:** ${result.description}\n\n⚠️ **تذكير:** تليجرام يمنع البوت من مراسلة أي مستخدم لم يضغط على زر START في البوت الفرعي أولاً.`);
            }
        } catch (e) {
            await ctx.reply("❌ حدث خطأ غير متوقع أثناء إرسال الرسالة.");
        }
        return;
    }

    // هـ) إرسال جماعي (Broadcast)
    if (session.state === 'WAITING_BROADCAST') {
        const { botId, token, ownerId } = session;
        await storage.removeItem(sessionKey);

        await ctx.reply("⚠️ ميزة الإذاعة الجماعية ستحتاج إلى قائمة بالـ IDs المسجلة مقدماً.");
        await ctx.reply("⚙️ العودة للوحة التحكم:", { reply_markup: await getBotControlKeyboard(botId, ownerId) });
        return;
    }

    // و) تغيير صورة البروفايل
    if (session.state === 'WAITING_PHOTO' && ctx.message.photo) {
        const { botId, token, ownerId } = session;
        await storage.removeItem(sessionKey);

        try {
            await ctx.reply("⏳ جاري رفع وتحديث الصورة...");

            const photo = ctx.message.photo.pop();
            const file = await ctx.api.getFile(photo.file_id);
            const fileUrl = `https://api.telegram.org/file/bot${MAIN_BOT_TOKEN}/${file.file_path}`;

            const response = await fetch(fileUrl);
            const arrayBuffer = await response.arrayBuffer();
            const buffer = Buffer.from(arrayBuffer);

            const Blob = globalThis.Blob;
            const fileBlob = new Blob([buffer], { type: 'image/jpeg' });

            const formData = new FormData();
            formData.append('photo', fileBlob, 'avatar.jpg');

            const setPhotoRes = await fetch(`https://api.telegram.org/bot${token}/setMyProfilePhoto`, {
                method: 'POST',
                body: formData
            });

            const result = await setPhotoRes.json();

            if (result.ok) {
                await ctx.reply("🚀 **تم تغيير صورة بروفايل البوت بنجاح!**", {
                    reply_markup: await getBotControlKeyboard(botId, ownerId)
                });
            } else {
                await ctx.reply(`❌ فشل تغيير الصورة: ${result.description}`);
            }
        } catch (err) {
            console.error("Profile Error:", err);
            await ctx.reply("❌ حدث خطأ أثناء معالجة الصورة.");
        }
        return;
    }

    // ز) حظر أدمن
    if (session.state === 'ADMIN_WAITING_BAN' && ctx.message.text) {
        const banId = Number(ctx.message.text.trim());
        await storage.removeItem(sessionKey);

        const targetData = await getUserData(banId);
        targetData.isBanned = !targetData.isBanned;
        await setUserData(banId, targetData);

        await ctx.reply(`⚙️ حالة المستخدم \`${banId}\` الآن: **${targetData.isBanned ? '🚫 محظور' : '✅ غير محظور'}**`, { parse_mode: "Markdown" });
        return;
    }
});

// 4️⃣ أزرار التحكم
async function getBotControlKeyboard(botId, ownerId) {
    const kb = new InlineKeyboard()
        .text("✏️ تغيير اسم البوت", `action_name_${ownerId}_${botId}`).row()
        .text("🖼️ تغيير صورة/بروفايل البوت", `action_photo_${ownerId}_${botId}`).row()
        .text("✉️ إرسال (وسائط/نص) لمستخدم محدد", `action_pm_${ownerId}_${botId}`).row()
        .text("🗑️ حذف هذا البوت تماماً", `action_delete_${ownerId}_${botId}`).row()
        .text("🔙 العودة للقائمة", "my_bots").row();

    return kb;
}

// قائمة البوتات
mainBot.callbackQuery('my_bots', async (ctx) => {
    await ctx.answerCallbackQuery();
    const userData = await getUserData(ctx.from.id);
    if (!userData.bots || userData.bots.length === 0) {
        return ctx.reply("❌ ليس لديك أي بوتات مسجلة حالياً.");
    }

    const keyboard = new InlineKeyboard();
    userData.bots.forEach(b => {
        keyboard.text(`🤖 ${b.name}`, `select_bot_${ctx.from.id}_${b.id}`).row();
    });

    await ctx.reply("اختر البوت الذي تريد التحكم به:", { reply_markup: keyboard });
});

mainBot.callbackQuery(/^select_bot_(\d+)_(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const ownerId = Number(ctx.match[1]);
    const botId = Number(ctx.match[2]);

    await ctx.reply(`⚙️ تحكم البوت (ID: \`${botId}\`):`, {
        reply_markup: await getBotControlKeyboard(botId, ownerId),
        parse_mode: "Markdown"
    });
});

// الأزرار والتفاعل
mainBot.callbackQuery(/^action_name_(\d+)_(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const ownerId = Number(ctx.match[1]);
    const botId = Number(ctx.match[2]);
    const uData = await getUserData(ownerId);
    const target = uData.bots.find(b => b.id === botId);

    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_NEW_NAME', botId, token: target.token, ownerId });
    await ctx.reply(`📝 أرسل **الاسم الجديد** للبوت (${target.name}):`);
});

mainBot.callbackQuery(/^action_photo_(\d+)_(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const ownerId = Number(ctx.match[1]);
    const botId = Number(ctx.match[2]);
    const uData = await getUserData(ownerId);
    const target = uData.bots.find(b => b.id === botId);

    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_PHOTO', botId, token: target.token, ownerId });
    await ctx.reply("🖼️ أرسل **الصورة** الجديدة لتكون بروفايل البوت:");
});

mainBot.callbackQuery(/^action_pm_(\d+)_(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const ownerId = Number(ctx.match[1]);
    const botId = Number(ctx.match[2]);
    const uData = await getUserData(ownerId);
    const target = uData.bots.find(b => b.id === botId);

    await storage.setItem(`session_${ctx.from.id}`, { state: 'WAITING_TARGET_USER', botId, token: target.token, ownerId });
    await ctx.reply("🎯 أرسل **معرف المستخدم (ID)** المستهدف:");
});

mainBot.callbackQuery(/^action_delete_(\d+)_(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const ownerId = Number(ctx.match[1]);
    const botId = Number(ctx.match[2]);

    const uData = await getUserData(ownerId);
    const bIndex = uData.bots.findIndex(b => b.id === botId);

    if (bIndex !== -1) {
        const removedBot = uData.bots[bIndex];
        uData.bots.splice(bIndex, 1);
        await setUserData(ownerId, uData);

        await ctx.reply(`🗑️ تم **حذف البوت (${removedBot.name})** بنجاح!`);
    } else {
        await ctx.reply("❌ البوت غير موجود.");
    }
});

// الأدمن
mainBot.callbackQuery('admin_panel', async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from.id !== ADMIN_ID) return;

    const keyboard = new InlineKeyboard()
        .text("🌐 جميع بوتات المستخدمين", "admin_all_user_bots").row()
        .text("🚫 حظر / إلغاء حظر مستخدم", "admin_ban_user").row();

    await ctx.reply("🛡️ **لوحة المشرف العام:**", { reply_markup: keyboard, parse_mode: "Markdown" });
});

mainBot.callbackQuery('admin_all_user_bots', async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from.id !== ADMIN_ID) return;

    const keys = await storage.keys();
    const keyboard = new InlineKeyboard();
    let count = 0;

    for (let key of keys) {
        if (key.startsWith('user_')) {
            const uid = key.replace('user_', '');
            const uData = await storage.getItem(key);
            if (uData.bots && uData.bots.length > 0) {
                uData.bots.forEach(b => {
                    count++;
                    keyboard.text(`🤖 ${b.name} | مالك: ${uid}`, `select_bot_${uid}_${b.id}`).row();
                });
            }
        }
    }

    if (count === 0) {
        return ctx.reply("❌ لا توجد أي بوتات مسجلة حالياً.");
    }

    await ctx.reply(`📊 **إجمالي البوتات المسجلة (${count}):**`, { reply_markup: keyboard });
});

mainBot.callbackQuery('admin_ban_user', async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.from.id !== ADMIN_ID) return;

    await storage.setItem(`session_${ctx.from.id}`, { state: 'ADMIN_WAITING_BAN' });
    await ctx.reply("🚫 أرسل **ID المستخدم** المراد حظره أو إلغاء حظره:");
});

// التشغيل
mainBot.start({
    onStart: (info) => console.log(`🚀 Master Bot Running: @${info.username}`)
});
