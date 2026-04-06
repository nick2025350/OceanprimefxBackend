// backend/utils/emailTemplates.js
const verificationEmailTemplate = (name, url) => {
  return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
          * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
          }
          body {
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            background: #0f172a;
            padding: 60px 20px;
          }
          .email-wrapper {
            max-width: 680px;
            margin: 0 auto;
            background: linear-gradient(145deg, #1e293b 0%, #334155 100%);
            border-radius: 24px;
            overflow: hidden;
            box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
          }
          .header-section {
            background: linear-gradient(135deg, #06b6d4 0%, #3b82f6 50%, #8b5cf6 100%);
            padding: 50px 40px;
            text-align: center;
            position: relative;
          }
          .header-section::before {
            content: '';
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background: url('data:image/svg+xml,<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="40" fill="rgba(255,255,255,0.1)"/></svg>');
            opacity: 0.1;
          }
          .icon-wrapper {
            width: 80px;
            height: 80px;
            background: rgba(255, 255, 255, 0.2);
            border-radius: 50%;
            margin: 0 auto 20px;
            display: flex;
            align-items: center;
            justify-content: center;
            backdrop-filter: blur(10px);
          }
          .icon-wrapper::before {
            content: '✓';
            font-size: 40px;
            color: white;
            font-weight: bold;
          }
          .header-section h2 {
            color: white;
            font-size: 32px;
            font-weight: 700;
            margin: 0;
            position: relative;
            letter-spacing: -0.5px;
          }
          .content-section {
            padding: 50px 40px;
            background: white;
          }
          .greeting {
            font-size: 24px;
            color: #1e293b;
            font-weight: 600;
            margin-bottom: 20px;
          }
          .content-section p {
            color: #475569;
            font-size: 16px;
            line-height: 1.8;
            margin-bottom: 20px;
          }
          .button-container {
            text-align: center;
            margin: 40px 0;
          }
          .verify-button {
            display: inline-block;
            padding: 18px 48px;
            background: linear-gradient(135deg, #06b6d4 0%, #3b82f6 50%, #8b5cf6 100%);
            color: white;
            text-decoration: none;
            border-radius: 50px;
            font-weight: 700;
            font-size: 18px;
            box-shadow: 0 10px 30px -5px rgba(59, 130, 246, 0.5);
            transition: all 0.3s ease;
            letter-spacing: 0.5px;
          }
          .info-box {
            background: linear-gradient(135deg, #fef3c7 0%, #fde68a 100%);
            border-left: 5px solid #f59e0b;
            padding: 20px;
            border-radius: 12px;
            margin: 30px 0;
          }
          .info-box p {
            color: #78350f;
            font-weight: 600;
            margin: 0;
            font-size: 15px;
          }
          .security-note {
            background: #f1f5f9;
            padding: 25px;
            border-radius: 12px;
            margin-top: 30px;
          }
          .security-note p {
            color: #64748b;
            font-size: 15px;
            margin: 0;
          }
          .footer-section {
            background: #0f172a;
            padding: 35px 40px;
            text-align: center;
          }
          .footer-section p {
            color: #94a3b8;
            font-size: 14px;
            margin: 0;
            line-height: 1.6;
          }
          .divider {
            height: 2px;
            background: linear-gradient(90deg, transparent, #e2e8f0, transparent);
            margin: 30px 0;
          }
        </style>
      </head>
      <body>
        <div class="email-wrapper">
          <div class="header-section">
            
            <h2>Verify Your Email Address</h2>
          </div>
          <div class="content-section">
            <div class="greeting">Hi ${name},</div>
            <p>Thank you for signing up! To complete your registration, please verify your email address by clicking the button below:</p>
            <div class="button-container">
              <a href="${url}" class="verify-button">Verify Email</a>
            </div>
            <div class="info-box">
              <p>⏰ This link will expire in 24 hours.</p>
            </div>
            <div class="divider"></div>
            <div class="security-note">
              <p>If you didn't create an account, you can safely ignore this email.</p>
            </div>
          </div>
          <div class="footer-section">
            <p>This is an automated email. Please do not reply to this message.</p>
          </div>
        </div>
      </body>
      </html>
    `;
};

const passwordResetTemplate = (name, url) => {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <style>
        * {
          margin: 0;
          padding: 0;
          box-sizing: border-box;
        }
        body {
          font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
          background: #0f172a;
          padding: 60px 20px;
        }
        .email-wrapper {
          max-width: 680px;
          margin: 0 auto;
          background: linear-gradient(145deg, #1e293b 0%, #334155 100%);
          border-radius: 24px;
          overflow: hidden;
          box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
        }
        .header-section {
          background: linear-gradient(135deg, #ec4899 0%, #ef4444 50%, #f97316 100%);
          padding: 50px 40px;
          text-align: center;
          position: relative;
        }
        .header-section::before {
          content: '';
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: url('data:image/svg+xml,<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="40" fill="rgba(255,255,255,0.1)"/></svg>');
          opacity: 0.1;
        }
        .icon-wrapper {
          width: 80px;
          height: 80px;
          background: rgba(255, 255, 255, 0.2);
          border-radius: 50%;
          margin: 0 auto 20px;
          display: flex;
          align-items: center;
          justify-content: center;
          backdrop-filter: blur(10px);
        }
        .icon-wrapper::before {
          content: '🔐';
          font-size: 36px;
        }
        .header-section h2 {
          color: white;
          font-size: 32px;
          font-weight: 700;
          margin: 0;
          position: relative;
          letter-spacing: -0.5px;
        }
        .content-section {
          padding: 50px 40px;
          background: white;
        }
        .greeting {
          font-size: 24px;
          color: #1e293b;
          font-weight: 600;
          margin-bottom: 20px;
        }
        .content-section p {
          color: #475569;
          font-size: 16px;
          line-height: 1.8;
          margin-bottom: 20px;
        }
        .button-container {
          text-align: center;
          margin: 40px 0;
        }
        .reset-button {
          display: inline-block;
          padding: 18px 48px;
          background: linear-gradient(135deg, #ec4899 0%, #ef4444 50%, #f97316 100%);
          color: white;
          text-decoration: none;
          border-radius: 50px;
          font-weight: 700;
          font-size: 18px;
          box-shadow: 0 10px 30px -5px rgba(239, 68, 68, 0.5);
          transition: all 0.3s ease;
          letter-spacing: 0.5px;
        }
        .warning-box {
          background: linear-gradient(135deg, #fee2e2 0%, #fecaca 100%);
          border-left: 5px solid #ef4444;
          padding: 20px;
          border-radius: 12px;
          margin: 30px 0;
        }
        .warning-box p {
          color: #7f1d1d;
          font-weight: 600;
          margin: 0;
          font-size: 15px;
        }
        .security-note {
          background: #f1f5f9;
          padding: 25px;
          border-radius: 12px;
          margin-top: 30px;
        }
        .security-note p {
          color: #64748b;
          font-size: 15px;
          margin: 0;
        }
        .footer-section {
          background: #0f172a;
          padding: 35px 40px;
          text-align: center;
        }
        .footer-section p {
          color: #94a3b8;
          font-size: 14px;
          margin: 0;
          line-height: 1.6;
        }
        .divider {
          height: 2px;
          background: linear-gradient(90deg, transparent, #e2e8f0, transparent);
          margin: 30px 0;
        }
      </style>
    </head>
    <body>
      <div class="email-wrapper">
        <div class="header-section">
          <div class="icon-wrapper"></div>
          <h2>Password Reset Request</h2>
        </div>
        <div class="content-section">
          <div class="greeting">Hi ${name},</div>
          <p>You requested a password reset for your account. Click the button below to set a new password:</p>
          <div class="button-container">
            <a href="${url}" class="reset-button">Reset Password</a>
          </div>
          <div class="warning-box">
            <p>⚠️ This link will expire in 10 minutes.</p>
          </div>
          <div class="divider"></div>
          <div class="security-note">
            <p>If you didn't request a password reset, you can safely ignore this email.</p>
          </div>
        </div>
        <div class="footer-section">
          <p>This is an automated email. Please do not reply to this message.</p>
        </div>
      </div>
    </body>
    </html>
  `;
};

// Add to exports
module.exports = {
  verificationEmailTemplate,
  passwordResetTemplate,
};
