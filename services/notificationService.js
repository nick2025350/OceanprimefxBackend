// Backend/services/notificationService.js (Updated to work with integrated socket)
const Notification = require("../models/Notification");
const User = require("../models/User");
const emailService = require("./notificationEmailService");

class NotificationService {
  constructor(io) {
    this.io = io;
  }

  // Create and send notification
  async createNotification({
    recipients,
    title,
    message,
    type,
    priority = "medium",
    data = {},
    relatedModel,
    relatedId,
    sendEmail = true,
  }) {
    try {
      const notifications = [];

      // Ensure recipients is an array
      const recipientIds = Array.isArray(recipients)
        ? recipients
        : [recipients];

      for (const recipientId of recipientIds) {
        const notification = await Notification.create({
          recipient: recipientId,
          title,
          message,
          type,
          priority,
          data,
          relatedModel,
          relatedId,
        });

        await notification.populate("recipient", "firstname lastname email");
        notifications.push(notification);

        // Send real-time notification via WebSocket
        this.sendRealTimeNotification(recipientId, notification);

        // Send email notification
        if (sendEmail) {
          this.sendEmailNotification(notification);
        }
      }

      return notifications;
    } catch (error) {
      console.error("Error creating notification:", error);
      throw error;
    }
  }

  // Send real-time notification via WebSocket (Updated for integrated socket)
  sendRealTimeNotification(userId, notification) {
    try {
      if (this.io) {
        // Use the utility function we added to the socket server
        if (this.io.sendNotificationToUser) {
          this.io.sendNotificationToUser(userId, {
            id: notification._id,
            title: notification.title,
            message: notification.message,
            type: notification.type,
            priority: notification.priority,
            data: notification.data,
            timeAgo: notification.timeAgo,
            createdAt: notification.createdAt,
          });
        } else {
          // Fallback to direct room emission
          this.io.to(`user_${userId}`).emit("newNotification", {
            id: notification._id,
            title: notification.title,
            message: notification.message,
            type: notification.type,
            priority: notification.priority,
            data: notification.data,
            timeAgo: notification.timeAgo,
            createdAt: notification.createdAt,
          });
        }
      }
    } catch (error) {
      console.error("Error sending real-time notification:", error);
    }
  }

  // Send email notification
  async sendEmailNotification(notification) {
    try {
      if (!notification.recipient.email) return;

      const emailTemplate = this.getEmailTemplate(notification);

      await emailService.sendEmail({
        to: notification.recipient.email,
        subject: notification.title,
        html: emailTemplate,
      });

      // Mark email as sent
      await Notification.findByIdAndUpdate(notification._id, {
        emailSent: true,
        emailSentAt: new Date(),
      });
    } catch (error) {
      console.error("Error sending email notification:", error);
    }
  }

  // Get notification for specific user
  async getUserNotifications(userId, page = 1, limit = 20) {
    try {
      const skip = (page - 1) * limit;

      const notifications = await Notification.find({ recipient: userId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("recipient", "firstname lastname");

      const total = await Notification.countDocuments({ recipient: userId });
      const unreadCount = await Notification.countDocuments({
        recipient: userId,
        read: false,
      });

      return {
        notifications,
        pagination: {
          current: page,
          pages: Math.ceil(total / limit),
          total,
          limit,
        },
        unreadCount,
      };
    } catch (error) {
      console.error("Error getting user notifications:", error);
      throw error;
    }
  }

  // Mark notification as read
  async markAsRead(notificationId, userId) {
    try {
      const notification = await Notification.findOneAndUpdate(
        { _id: notificationId, recipient: userId },
        { read: true, readAt: new Date() },
        { new: true }
      );

      if (notification && this.io) {
        // Send real-time update
        this.io.to(`user_${userId}`).emit("notificationRead", {
          notificationId: notification._id,
        });
      }

      return notification;
    } catch (error) {
      console.error("Error marking notification as read:", error);
      throw error;
    }
  }

  // Mark all notifications as read for a user
  async markAllAsRead(userId) {
    try {
      await Notification.updateMany(
        { recipient: userId, read: false },
        { read: true, readAt: new Date() }
      );

      // Send real-time update
      if (this.io) {
        this.io.to(`user_${userId}`).emit("allNotificationsRead");
      }

      return true;
    } catch (error) {
      console.error("Error marking all notifications as read:", error);
      throw error;
    }
  }

  // Delete notification
  async deleteNotification(notificationId, userId) {
    try {
      const notification = await Notification.findOneAndDelete({
        _id: notificationId,
        recipient: userId,
      });

      if (notification && this.io) {
        // Send real-time update
        this.io.to(`user_${userId}`).emit("notificationDeleted", {
          notificationId: notification._id,
        });
      }

      return notification;
    } catch (error) {
      console.error("Error deleting notification:", error);
      throw error;
    }
  }

  // Get email template for different notification types
  getEmailTemplate(notification) {
    const { type, title, message, recipient, data } = notification;
    const userName = `${recipient.firstname} ${recipient.lastname}`;

    // 🔍 DEBUG: Log what data we have for email template
    if (type === "account_created") {
      console.log("🔍 [EMAIL] === EMAIL TEMPLATE DEBUG START ===");
      console.log("🔍 [EMAIL] notification.data:", data);
      console.log("🔍 [EMAIL] data.investorPassword:", data.investorPassword);
      console.log("🔍 [EMAIL] data.masterPassword:", data.masterPassword);
      console.log("🔍 [EMAIL] data.platform:", data.platform);
      console.log("🔍 [EMAIL] === EMAIL TEMPLATE DEBUG END ===");
    }

    const baseTemplate = (content) => `
           <!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>${title}</title>
            <style>
                @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;700;900&display=swap');
                
                body {
                    margin: 0;
                    padding: 0;
                    background: radial-gradient(circle at 20% 50%, #FF006E 0%, #8338EC 40%, #3A86FF 100%);
                    font-family: 'Space Grotesk', sans-serif;
                    padding: 50px 15px;
                    min-height: 100vh;
                }
                .email-container {
                    max-width: 700px;
                    margin: 0 auto;
                    background: #0A0E27;
                    border-radius: 30px;
                    overflow: hidden;
                    box-shadow: 
                        0 0 0 1px rgba(255, 255, 255, 0.1),
                        0 30px 90px rgba(0, 0, 0, 0.6),
                        inset 0 1px 0 rgba(255, 255, 255, 0.05);
                    position: relative;
                }
                .container-glow {
                    position: absolute;
                    top: -50%;
                    left: -50%;
                    width: 200%;
                    height: 200%;
                    background: radial-gradient(circle, rgba(131, 56, 236, 0.3) 0%, transparent 70%);
                    animation: rotate 20s linear infinite;
                    pointer-events: none;
                }
                @keyframes rotate {
                    0% { transform: rotate(0deg); }
                    100% { transform: rotate(360deg); }
                }
                .top-stripe {
                    height: 6px;
                    background: linear-gradient(90deg, #FF006E 0%, #8338EC 50%, #3A86FF 100%);
                }
                .header-zone {
                    padding: 50px 40px;
                    text-align: center;
                    position: relative;
                    background: linear-gradient(180deg, rgba(131, 56, 236, 0.15) 0%, transparent 100%);
                }
                .floating-orb {
                    width: 100px;
                    height: 100px;
                    margin: 0 auto 25px;
                    position: relative;
                    animation: float 3s ease-in-out infinite;
                }
                @keyframes float {
                    0%, 100% { transform: translateY(0px); }
                    50% { transform: translateY(-10px); }
                }
                .orb-inner {
                    width: 100%;
                    height: 100%;
                    background: linear-gradient(135deg, #FF006E 0%, #8338EC 50%, #3A86FF 100%);
                    border-radius: 50%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 48px;
                    box-shadow: 
                        0 0 40px rgba(131, 56, 236, 0.6),
                        inset 0 2px 10px rgba(255, 255, 255, 0.3);
                    position: relative;
                }
                .orb-inner::before {
                    content: '';
                    position: absolute;
                    top: 10%;
                    left: 20%;
                    width: 30%;
                    height: 30%;
                    background: rgba(255, 255, 255, 0.4);
                    border-radius: 50%;
                    filter: blur(10px);
                }
                .header-zone h1 {
                    color: #FFFFFF;
                    font-size: 34px;
                    font-weight: 900;
                    margin: 0 0 12px 0;
                    text-transform: uppercase;
                    letter-spacing: 2px;
                    background: linear-gradient(135deg, #FF006E 0%, #8338EC 50%, #3A86FF 100%);
                    -webkit-background-clip: text;
                    -webkit-text-fill-color: transparent;
                    background-clip: text;
                }
                .header-zone .tagline {
                    color: #A0A0BF;
                    font-size: 15px;
                    margin: 0;
                    font-weight: 400;
                }
                .main-body {
                    padding: 45px 40px;
                    position: relative;
                }
                .holographic-badge {
                    display: inline-block;
                    background: linear-gradient(135deg, #FF006E 0%, #8338EC 100%);
                    color: white;
                    padding: 12px 28px;
                    border-radius: 30px;
                    font-size: 11px;
                    font-weight: 900;
                    text-transform: uppercase;
                    letter-spacing: 2px;
                    margin-bottom: 30px;
                    box-shadow: 
                        0 4px 20px rgba(131, 56, 236, 0.5),
                        inset 0 1px 0 rgba(255, 255, 255, 0.3);
                    position: relative;
                }
                .holographic-badge::after {
                    content: '';
                    position: absolute;
                    top: 0;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    background: linear-gradient(45deg, transparent 30%, rgba(255, 255, 255, 0.3) 50%, transparent 70%);
                    border-radius: 30px;
                    animation: shine 3s infinite;
                }
                @keyframes shine {
                    0% { transform: translateX(-100%); }
                    100% { transform: translateX(100%); }
                }
                .welcome-text {
                    font-size: 28px;
                    color: #FFFFFF;
                    font-weight: 900;
                    margin: 0 0 20px 0;
                }
                .description-text {
                    color: #B8B8D1;
                    font-size: 16px;
                    line-height: 1.8;
                    margin-bottom: 35px;
                }
                .glass-panel {
                    background: rgba(255, 255, 255, 0.03);
                    backdrop-filter: blur(20px);
                    border: 1px solid rgba(255, 255, 255, 0.08);
                    border-radius: 20px;
                    padding: 35px;
                    margin: 30px 0;
                    position: relative;
                    box-shadow: 
                        0 8px 32px rgba(0, 0, 0, 0.3),
                        inset 0 1px 0 rgba(255, 255, 255, 0.05);
                }
                .glass-panel::before {
                    content: '';
                    position: absolute;
                    top: 0;
                    left: 0;
                    width: 4px;
                    height: 100%;
                    background: linear-gradient(180deg, #FF006E 0%, #8338EC 50%, #3A86FF 100%);
                    border-radius: 20px 0 0 20px;
                }
                .glass-panel h3 {
                    color: #FFFFFF;
                    font-size: 20px;
                    font-weight: 900;
                    margin: 0 0 25px 0;
                    text-transform: uppercase;
                    letter-spacing: 1px;
                }
                .glass-panel p {
                    color: #D0D0E5;
                    font-size: 15px;
                    margin: 16px 0;
                    line-height: 1.7;
                    display: flex;
                    align-items: baseline;
                }
                .glass-panel p strong {
                    color: #FFFFFF;
                    font-weight: 700;
                    min-width: 180px;
                    display: inline-block;
                }
                .alert-panel {
                    background: rgba(255, 0, 110, 0.08);
                    border: 2px solid rgba(255, 0, 110, 0.3);
                    border-radius: 16px;
                    padding: 25px;
                    margin: 30px 0;
                    position: relative;
                    overflow: hidden;
                }
                .alert-panel::before {
                    content: '';
                    position: absolute;
                    top: 0;
                    left: -100%;
                    width: 100%;
                    height: 100%;
                    background: linear-gradient(90deg, transparent, rgba(255, 0, 110, 0.1), transparent);
                    animation: alertShine 2s infinite;
                }
                @keyframes alertShine {
                    0% { left: -100%; }
                    100% { left: 100%; }
                }
                .alert-panel h4 {
                    color: #FF006E;
                    margin: 0 0 12px 0;
                    font-size: 18px;
                    font-weight: 900;
                    text-transform: uppercase;
                }
                .alert-panel p {
                    margin: 0;
                    color: #FFB3D9;
                    font-size: 15px;
                    font-weight: 600;
                }
                .neon-divider {
                    height: 1px;
                    background: linear-gradient(90deg, transparent, #8338EC, transparent);
                    margin: 35px 0;
                    box-shadow: 0 0 10px rgba(131, 56, 236, 0.5);
                }
                .footer-dark {
                    background: rgba(0, 0, 0, 0.3);
                    padding: 35px 40px;
                    text-align: center;
                    border-top: 1px solid rgba(255, 255, 255, 0.05);
                }
                .footer-dark p {
                    color: #8080A0;
                    font-size: 13px;
                    margin: 8px 0;
                    line-height: 1.7;
                }
            </style>
        </head>
        <body>
            <div class="email-container">
                <div class="container-glow"></div>
                <div class="top-stripe"></div>
                <div class="header-zone">
                    <div class="floating-orb">
                        <div class="orb-inner">🔔</div>
                    </div>
                    <h1>Test CRM Notification</h1>
                    <p class="tagline">Important update for your account</p>
                </div>
                <div class="main-body">
                    <div class="holographic-badge">${type
                      .replace("_", " ")
                      .toUpperCase()}</div>
                    <h2 class="welcome-text">Hi ${userName}!</h2>
                    ${content}
                    <div class="neon-divider"></div>
                    <div style="background: rgba(255, 255, 255, 0.02); padding: 25px; border-radius: 12px; text-align: center; border: 1px solid rgba(255, 255, 255, 0.05);">
                        <p style="color: #9090B0; font-size: 14px; margin: 8px 0;">This is an automated notification from Test CRM.</p>
                        <p style="color: #9090B0; font-size: 14px; margin: 8px 0;">If you have any questions, please contact our support team.</p>
                    </div>
                </div>
                <div class="footer-dark">
                    <p>© Test CRM - All Rights Reserved</p>
                </div>
            </div>
        </body>
        </html>
    `;

    // Return appropriate template based on notification type
    switch (type) {
      case "account_created":
        return baseTemplate(`
                <p class="description-text">${message}</p>
                <div class="glass-panel">
                    <h3>📊 Account Details</h3>
                    <p><strong>MT5 Account:</strong> ${
                      data.mt5Account || "N/A"
                    }</p>
                    <p><strong>Account Type:</strong> ${
                      data.accountType || "N/A"
                    }</p>
                    <p><strong>Leverage:</strong> ${data.leverage || "N/A"}</p>
                    <p><strong>Platform:</strong> ${data.platform || "N/A"}</p>
                    <p><strong>Investor Password:</strong> ${
                      data.investorPassword || "N/A"
                    }</p>
                    <p><strong>Master Password:</strong> ${
                      data.masterPassword || "N/A"
                    }</p>
                </div>
            `);

      case "deposit_status":
        const statusColor =
          data.status === "Approved"
            ? "#00FFA3"
            : data.status === "Rejected"
            ? "#FF006E"
            : "#FFB800";
        console.log("Deposit status data:", data);
        return baseTemplate(`
                <p class="description-text">${message}</p>
                <div class="glass-panel">
                    <h3>💰 Deposit Information</h3>
                    <p><strong>Amount:</strong> $${data.amount || "N/A"}</p>
                    <p><strong>Status:</strong> <span style="color: ${statusColor}; font-weight: 900; font-size: 18px; text-shadow: 0 0 10px ${statusColor};">${
          data.status || "N/A"
        }</span></p>
                    <p><strong>Payment Method:</strong> ${
                      data.paymentMethod || "N/A"
                    }</p>
                </div>
            `);

      case "ticket_update":
        return baseTemplate(`
                <p class="description-text">${message}</p>
                <div class="glass-panel">
                    <h3>🎫 Ticket Information</h3>
                    <p><strong>Ticket Number:</strong> ${
                      data.ticketNumber || "N/A"
                    }</p>
                    <p><strong>Subject:</strong> ${data.subject || "N/A"}</p>
                    <p><strong>Type:</strong> ${data.updateType || "N/A"}</p>
                    <p><strong>Message:</strong> ${
                      data.messagePreview || "N/A"
                    }</p>
                    <p><strong>Status:</strong> ${data.status || "N/A"}</p>
                </div>
            `);

      case "password_changed":
        const securityColor = "#FF006E";
        return baseTemplate(`
                <p class="description-text">${message}</p>
                <div class="glass-panel">
                    <h3>🔐 Security Update</h3>
                    <p><strong>MT5 Account:</strong> ${
                      data.mt5Account || "N/A"
                    }</p>
                    <p><strong>Account Type:</strong> ${
                      data.accountType || "N/A"
                    }</p>
                    <p><strong>Investor Password:</strong> ${
                      data.investor_pwd || "N/A"
                    }</p>
                    <p><strong>Master Password:</strong> ${
                      data.master_pwd || "N/A"
                    }</p>
                    <p><strong>Platform:</strong> ${data.platform || "N/A"}</p>
                    <p><strong>Changed Passwords:</strong> <span style="color: ${securityColor}; font-weight: 900; text-shadow: 0 0 10px ${securityColor};">${
          data.changedPasswords ? data.changedPasswords.join(", ") : "N/A"
        }</span></p>
                    <p><strong>Date:</strong> ${data.changeDate || "N/A"}</p>
                    <p><strong>Time:</strong> ${data.changeTime || "N/A"}</p>
                </div>
                <div class="alert-panel">
                    <h4>🔒 Security Notice</h4>
                    <p>If you did not make this change, please contact our support team immediately.</p>
                </div>
            `);

      default:
        return baseTemplate(`
                <p class="description-text">${message}</p>
                <div class="glass-panel">
                    <h3>📋 Details</h3>
                    <p>Please check your account for more information.</p>
                </div>
            `);
    }
  }
  // Clean up old notifications (keep last 90 days)
  async cleanupOldNotifications(daysToKeep = 90) {
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);

      const result = await Notification.deleteMany({
        createdAt: { $lt: cutoffDate },
      });

      return result.deletedCount;
    } catch (error) {
      console.error("Error cleaning up old notifications:", error);
      throw error;
    }
  }

  // Get all admin users
  async getAdminUsers() {
    try {
      return await User.find({
        role: { $in: ["admin", "superadmin"] },
        status: "activated",
      }).select("_id");
    } catch (error) {
      console.error("Error getting admin users:", error);
      return [];
    }
  }
}

module.exports = NotificationService;
