const db = require('../../models');
const {
  UserTable,
  SellersTable,
  Product,
  Post,
  Auction,
  GroupBuy,
  SwapDeal,
  BuyerNeed,
  UserFollows,
  SavedItem,
  PostLike,
  ProductLike,
  Notification
} = db;
const crypto = require('crypto');
const redisClient = require('../config/redisdb');
const { sendEmail, emailTemplates } = require('../services/emailService');

const TOKEN_EXPIRY_SECONDS = 15 * 60; // 15 minutes
const REDIS_PREFIX = 'delete_account:';

// Shared styling: clean brand white & coastal teal-green
const pageStyles = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: #f4f9fa;
    color: #163034;
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .container {
    background: #ffffff;
    border: 1px solid #dcebef;
    border-radius: 16px;
    padding: 36px 32px;
    max-width: 460px;
    width: 100%;
    box-shadow: 0 12px 32px rgba(47, 127, 136, 0.08);
  }
  h1 { font-size: 1.5rem; margin-bottom: 10px; color: #163034; }
  h2 { font-size: 1.25rem; margin-bottom: 16px; color: #2f7f88; }
  p { color: #547278; line-height: 1.6; margin-bottom: 16px; font-size: 14px; }
  ul { color: #547278; margin-left: 20px; margin-bottom: 24px; font-size: 14px; line-height: 1.8; }
  label { display: block; color: #2c4a4f; font-weight: 500; margin-bottom: 8px; font-size: 14px; }
  input[type="email"] {
    width: 100%;
    padding: 12px 16px;
    background: #f8fbfc;
    border: 1px solid #cde2e6;
    border-radius: 10px;
    color: #163034;
    font-size: 16px;
    margin-bottom: 20px;
  }
  input[type="email"]:focus {
    outline: none;
    border-color: #2f7f88;
    background: #ffffff;
    box-shadow: 0 0 0 3px rgba(136, 184, 192, 0.28);
  }
  button {
    width: 100%;
    padding: 14px 20px;
    background: #2f7f88;
    color: #ffffff;
    border: none;
    border-radius: 10px;
    font-size: 16px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.2s;
  }
  button:hover { background: #256870; }
  .success { color: #15803d; background: #f0fdf4; border: 1px solid #bbf7d0; padding: 12px 14px; border-radius: 8px; }
  .error { color: #b91c1c; background: #fef2f2; border: 1px solid #fecaca; padding: 12px 14px; border-radius: 8px; margin-bottom: 16px; }
  .note { font-size: 13px; color: #6c888e; margin-top: 20px; }
  a { color: #2f7f88; font-weight: 600; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .brand-header { text-align: center; margin-bottom: 24px; padding-bottom: 16px; border-bottom: 1px solid #eaf3f5; }
  .brand-header img { width: 72px; height: 72px; border-radius: 14px; object-fit: contain; background: #ffffff; }
  .brand-header .brand-name { font-size: 1.25rem; font-weight: 700; color: #2f7f88; margin-top: 6px; letter-spacing: 0.3px; }
`;

/**
 * GET /delete-account - Form page
 */
const getDeleteAccountForm = (req, res) => {
  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Delete Account - BlueWhale</title>
  <style>${pageStyles}</style>
</head>
<body>
  <div class="container">
    <div class="brand-header">
      <img src="/public/newbluwhalelogo.jpeg" alt="BlueWhale" />
      <div class="brand-name">BlueWhale</div>
    </div>
    <h1>Delete Your Account</h1>
    <p>
      This will permanently delete your account information such as email, profile data, and personal details.
      Some content (products, posts) may remain in anonymized form for marketplace integrity.
    </p>
    <ul>
      <li>Personal information will be permanently anonymized</li>
      <li>Your profile and account data will be removed</li>
      <li>Products and posts will be deactivated</li>
      <li>This action cannot be undone</li>
    </ul>
    <form method="POST" action="/delete-account/request">
      <label for="email">Enter your account email</label>
      <input type="email" id="email" name="email" placeholder="you@example.com" required autocomplete="email" />
      <button type="submit">Send Deletion Link</button>
    </form>
    <p class="note">
      We will send a secure link to your email. Click it within 15 minutes to complete the deletion.
    </p>
  </div>
</body>
</html>`;
  res.send(html);
};

/**
 * POST /delete-account/request - Send magic link to email
 */
const postDeleteAccountRequest = async (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  if (!email) {
    return res.status(400).send(renderErrorPage('Please enter your email address.'));
  }

  try {
    const user = await UserTable.findOne({
      where: { email },
      attributes: ['id', 'email', 'fullName', 'accountStatus']
    });

    if (!user) {
      // Don't reveal whether account exists - show same success message
      return res.send(renderCheckEmailPage());
    }

    if (user.accountStatus === 'deactivated') {
      return res.send(renderCheckEmailPage());
    }

    const token = crypto.randomBytes(32).toString('hex');
    const redisKey = `${REDIS_PREFIX}${token}`;
    await redisClient.setEx(redisKey, TOKEN_EXPIRY_SECONDS, user.id);

    const baseUrl = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/$/, '');
    const confirmUrl = `${baseUrl}/delete-account/confirm?token=${token}`;

    const template = emailTemplates.accountDeletionMagicLink(user.fullName || 'User', confirmUrl);
    await sendEmail(user.email, template.subject, template.html, 'account-deletion');

    return res.send(renderCheckEmailPage());
  } catch (error) {
    console.error('Delete account request error:', error);
    return res.status(500).send(renderErrorPage('Something went wrong. Please try again later.'));
  }
};

/**
 * GET /delete-account/confirm?token=xxx - Verify token and delete
 */
const getDeleteAccountConfirm = async (req, res) => {
  const { token } = req.query;
  if (!token) {
    return res.status(400).send(renderErrorPage('Invalid or missing link. Please request a new deletion link.'));
  }

  try {
    const redisKey = `${REDIS_PREFIX}${token}`;
    const userId = await redisClient.get(redisKey);
    if (!userId) {
      return res.status(400).send(renderErrorPage('This link has expired or already been used. Please request a new deletion link.'));
    }

    await redisClient.del(redisKey);

    const user = await UserTable.findByPk(userId);
    if (!user || user.accountStatus === 'deactivated') {
      return res.send(renderSuccessPage('Your account has already been deleted or does not exist.'));
    }

    const { performAccountDeletion } = require('./authcontroller');
    await performAccountDeletion(userId, 'User requested deletion via web form');

    return res.send(renderSuccessPage('Your account has been successfully deleted. All your personal information has been anonymized.'));
  } catch (error) {
    console.error('Delete account confirm error:', error);
    return res.status(500).send(renderErrorPage('Something went wrong. Please try again or contact support.'));
  }
};

function renderCheckEmailPage() {
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Check Your Email - BlueWhale</title>
  <style>${pageStyles}</style>
</head>
<body>
  <div class="container">
    <div class="brand-header">
      <img src="/public/newbluwhalelogo.jpeg" alt="BlueWhale" />
      <div class="brand-name">BlueWhale</div>
    </div>
    <h1>Check Your Email</h1>
    <p class="success">
      If an account exists with that email, we've sent you a secure link to delete your account.
      The link expires in 15 minutes.
    </p>
    <p>Please check your inbox (and spam folder) and click the link to complete the deletion.</p>
    <p class="note"><a href="/delete-account">Request another link</a></p>
  </div>
</body>
</html>`;
}

function renderSuccessPage(message) {
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Account Deleted - BlueWhale</title>
  <style>${pageStyles}</style>
</head>
<body>
  <div class="container">
    <div class="brand-header">
      <img src="/public/newbluwhalelogo.jpeg" alt="BlueWhale" />
      <div class="brand-name">BlueWhale</div>
    </div>
    <h1>Account Deleted</h1>
    <p class="success">${message}</p>
    <p>Thank you for using BlueWhale.</p>
  </div>
</body>
</html>`;
}

function renderErrorPage(message) {
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Error - BlueWhale</title>
  <style>${pageStyles}</style>
</head>
<body>
  <div class="container">
    <div class="brand-header">
      <img src="/public/newbluwhalelogo.jpeg" alt="BlueWhale" />
      <div class="brand-name">BlueWhale</div>
    </div>
    <h1>Unable to Complete</h1>
    <p class="error">${message}</p>
    <p><a href="/delete-account">Try again</a></p>
  </div>
</body>
</html>`;
}

module.exports = {
  getDeleteAccountForm,
  postDeleteAccountRequest,
  getDeleteAccountConfirm
};
