import nodemailer from "nodemailer";
import { repository } from "./newsService.ts";
import type { News } from "../dao/db.ts";
import { CONFIG } from "../configs/configProvider.ts";

const sendMail = async (to: string, subject: string, html: string) => {
    const transporter = nodemailer.createTransport({
        service: Bun.env.MAIL_HOST,
        auth: {
            user: Bun.env.MAIL_USERNAME,
            pass: Bun.env.MAIL_PASSWORD,
        },
    });

    const mailOptions = {
        from: Bun.env.MAIL_USERNAME,
        bcc: to,
        subject: subject,
        html: html,
    };

    await transporter.sendMail(mailOptions);
};

export async function sendNews() {
    const news = await repository.find();
    const to = CONFIG.email_notifications.subscribers.join(", ");
    const subject = "News Proposal";
    const html = news
        .map((n: News) => {
            const summary = n.summary ? `<p>${Bun.escapeHTML(n.summary).replaceAll("\n", "<br>")}</p>` : "";
            return `<h1>${Bun.escapeHTML(n.title)}</h1>${summary}<p>${Bun.escapeHTML(n.url)}</p>`;
        })
        .join("<hr>");
    await sendMail(to, subject, html);
}
