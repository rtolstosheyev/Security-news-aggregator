import nodemailer from "nodemailer";
import { repository } from "./newsService";
import { CONFIG, ENV } from "../configs/configProvider";

const sendMail = async (to: string, subject: string, html: string) => {
    if (!ENV.MAIL_HOST || !ENV.MAIL_USERNAME || !ENV.MAIL_PASSWORD) throw new Error("Missing mail settings");
    const transporter = nodemailer.createTransport({
        service: ENV.MAIL_HOST,
        auth: {
            user: ENV.MAIL_USERNAME,
            pass: ENV.MAIL_PASSWORD,
        },
    });

    await transporter.sendMail({
        from: ENV.MAIL_USERNAME,
        bcc: to,
        subject,
        html,
    });
};

export async function sendNews() {
    const news = await repository.find();
    const to = CONFIG.email_notifications.subscribers.join(", ");
    const subject = "News Proposal";
    const html = news
        .map((n) => {
            const summary = n.summary ? `<p>${Bun.escapeHTML(n.summary).replaceAll("\n", "<br>")}</p>` : "";
            return `<h1>${Bun.escapeHTML(n.title)}</h1>${summary}<p>${Bun.escapeHTML(n.url)}</p>`;
        })
        .join("<hr>");
    await sendMail(to, subject, html);
}
