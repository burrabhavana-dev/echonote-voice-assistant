import smtplib
from email.message import EmailMessage
from pathlib import Path
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from ..config import get_settings

settings = get_settings()


def generate_summary_pdf(
    output_path: Path,
    title: str,
    created_at: str,
    summary: str,
    main_points: list[str],
    transcript: str,
) -> Path:
    """Generate a clean, structured PDF report for a recording summary."""
    doc = SimpleDocTemplate(str(output_path), pagesize=LETTER)
    styles = getSampleStyleSheet()
    story = []

    story.append(Paragraph(f"<b>{title}</b>", styles["Title"]))
    story.append(Paragraph(f"Recorded: {created_at}", styles["Normal"]))
    story.append(Spacer(1, 12))

    story.append(Paragraph("<b>Summary</b>", styles["Heading2"]))
    story.append(Paragraph(summary.replace("\n", "<br/>"), styles["Normal"]))
    story.append(Spacer(1, 12))

    story.append(Paragraph("<b>Main Points & Notifications</b>", styles["Heading2"]))
    for point in main_points:
        story.append(Paragraph(f"• {point}", styles["Normal"]))
    story.append(Spacer(1, 12))

    story.append(Paragraph("<b>Full Transcript</b>", styles["Heading2"]))
    story.append(Paragraph(transcript.replace("\n", "<br/>"), styles["Normal"]))

    doc.build(story)
    return output_path


def send_pdf_email(to_email: str, subject: str, body: str, pdf_path: Path) -> dict[str, str]:
    """Send generated PDF summary to the user's email via SMTP."""
    if not (settings.smtp_user and settings.smtp_password):
        return {
            "status": "generated_only",
            "message": (
                f"PDF generated at {pdf_path.name}. Configure SMTP_USER and SMTP_PASSWORD in backend/.env to send real emails."
            ),
        }

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = settings.email_from or settings.smtp_user
    msg["To"] = to_email
    msg.set_content(body)

    with open(pdf_path, "rb") as f:
        msg.add_attachment(
            f.read(),
            maintype="application",
            subtype="pdf",
            filename=pdf_path.name,
        )

    with smtplib.SMTP(settings.smtp_host, settings.smtp_port) as server:
        server.starttls()
        server.login(settings.smtp_user, settings.smtp_password)
        server.send_message(msg)

    return {"status": "sent", "message": f"Summary PDF emailed to {to_email}."}
