const db = require('../../models');
const zernioService = require('../services/zernioService');

class SellerSocialController {

  /**
   * Helper: Resolve seller record for authenticated user
   */
  async resolveSeller(userId) {
    const { SellersTable } = db;
    let seller = await SellersTable.findOne({ where: { userId } });
    if (!seller) {
      seller = await SellersTable.findByPk(userId);
    }
    return seller;
  }

  /**
   * GET /api/seller/social/settings
   * Fetch connected social accounts & default settings
   */
  async getSocialSettings(req, res) {
    try {
      const userId = req.user.id;
      const seller = await this.resolveSeller(userId);

      if (!seller) {
        return res.status(403).json({
          success: false,
          message: 'Only verified sellers can access social integration settings'
        });
      }

      // Sync live connected accounts from Zernio before fetching
      try {
        await zernioService.syncConnectedAccounts(seller.id);
      } catch (syncErr) {
        console.warn('Non-blocking social sync error:', syncErr.message);
      }

      const { SellerSocialAccount } = db;
      const accounts = await SellerSocialAccount.findAll({
        where: { sellerId: seller.id },
        order: [['created_at', 'DESC']]
      });

      const formattedAccounts = accounts.map(acc => ({
        id: acc.id,
        platform: acc.platform,
        accountName: acc.accountName,
        accountId: acc.accountId,
        isConnected: acc.isConnected,
        autoPostDefault: acc.autoPostDefault,
        connectedAt: acc.created_at || acc.createdAt
      }));

      // Calculate global default (true if any connected account is set to default ON)
      const globalAutoPostDefault = accounts.length > 0
        ? accounts.some(acc => acc.autoPostDefault && acc.isConnected)
        : true;

      return res.status(200).json({
        success: true,
        data: {
          autoPostDefault: globalAutoPostDefault,
          connectedAccounts: formattedAccounts
        }
      });
    } catch (error) {
      console.error('Error fetching seller social settings:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to retrieve social settings',
        error: error.message
      });
    }
  }

  /**
   * POST /api/seller/social/connect-url
   * Generate Zernio OAuth connection URL
   */
  async getConnectUrl(req, res) {
    try {
      const userId = req.user.id;
      const { platform } = req.body || {};

      if (!platform) {
        return res.status(400).json({
          success: false,
          message: 'Target platform is required (facebook, instagram, whatsapp)'
        });
      }

      const seller = await this.resolveSeller(userId);
      if (!seller) {
        return res.status(403).json({
          success: false,
          message: 'Only verified sellers can connect social accounts'
        });
      }

      // Pass seller object so zernioService can fetch/create Zernio profileId (POST /v1/profiles)
      const result = await zernioService.getConnectUrl(seller, platform.toLowerCase());

      if (!result.success) {
        return res.status(400).json({
          success: false,
          message: result.error || 'Failed to fetch Zernio connect URL',
          details: result.error
        });
      }

      return res.status(200).json({
        success: true,
        message: `Connect URL generated for ${platform}`,
        data: {
          platform: platform.toLowerCase(),
          connectUrl: result.connectUrl || result.authUrl,
          authUrl: result.authUrl || result.connectUrl,
          profileId: result.profileId
        }
      });
    } catch (error) {
      const errorData = error.response?.data || error.message;
      console.error('Error generating social connect URL:', errorData);
      return res.status(500).json({
        success: false,
        message: 'Failed to generate connection URL',
        error: error.response?.data?.message || error.message,
        details: errorData
      });
    }
  }

  /**
   * GET /api/seller/social/callback
   * Handle OAuth redirect callback from Zernio
   */
  async handleOAuthCallback(req, res) {
    try {
      console.log('📡 [Zernio OAuth Callback Received]:', req.query);
      const { seller_id, sellerId, zernio_profile_id, profileId, state } = req.query;

      let extractedProfileId = profileId || zernio_profile_id;
      let extractedSellerId = sellerId || seller_id;

      if (state && typeof state === 'string' && state.includes('-')) {
        const parts = state.split('-');
        if (parts.length >= 2) {
          if (!extractedSellerId) extractedSellerId = parts[0];
          if (!extractedProfileId) extractedProfileId = parts[1];
        }
      }

      if (extractedSellerId) {
        try {
          await zernioService.syncConnectedAccounts(extractedSellerId);
        } catch (syncErr) {
          console.warn('Sync on callback error:', syncErr.message);
        }
      }

      res.send(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>Social Account Connected - BlueWhale</title>
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <link rel="icon" type="image/jpeg" href="/public/newbluwhalelogo.jpeg" />
          <script>
            setTimeout(function() {
              window.location.href = "bluewhalemarketplace://social-connected";
            }, 1000);
          </script>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; background: #f4f9fa; color: #163034; text-align: center; }
            .card { background: #ffffff; border: 1px solid #dcebef; padding: 2rem; border-radius: 18px; max-width: 90%; width: 360px; box-shadow: 0 12px 32px rgba(47, 127, 136, 0.1); }
            .logo { width: 64px; height: 64px; object-fit: contain; border-radius: 14px; margin-bottom: 12px; }
            h2 { margin: 0 0 8px 0; font-size: 20px; color: #2f7f88; }
            p { color: #547278; font-size: 14px; margin-bottom: 24px; line-height: 1.5; }
            button { background: #2f7f88; color: white; border: none; padding: 12px 24px; border-radius: 10px; font-weight: 600; font-size: 15px; cursor: pointer; width: 100%; }
            button:hover { background: #256870; }
          </style>
        </head>
        <body>
          <div class="card">
            <img class="logo" src="/public/newbluwhalelogo.jpeg" alt="BlueWhale" />
            <h2>Account Connected!</h2>
            <p>Your social account was linked to BlueWhale Marketplace successfully.</p>
            <button onclick="window.close()">Return to App</button>
          </div>
        </body>
        </html>
      `);
    } catch (error) {
      console.error('Error handling OAuth callback:', error);
      res.status(500).send('Error completing social connection.');
    }
  }

  /**
   * PUT /api/seller/social/settings
   * Update global auto-post default setting or account toggles
   */
  async updateSocialSettings(req, res) {
    try {
      const userId = req.user.id;
      const { autoPostDefault, accountId, autoPostEnabled } = req.body || {};

      const seller = await this.resolveSeller(userId);
      if (!seller) {
        return res.status(403).json({
          success: false,
          message: 'Seller profile required'
        });
      }

      const { SellerSocialAccount } = db;

      if (accountId !== undefined) {
        // Toggle specific account
        const account = await SellerSocialAccount.findOne({
          where: { id: accountId, sellerId: seller.id }
        });
        if (account) {
          await account.update({ autoPostDefault: !!autoPostEnabled });
        }
      } else if (autoPostDefault !== undefined) {
        // Update all connected accounts for seller
        await SellerSocialAccount.update(
          { autoPostDefault: !!autoPostDefault },
          { where: { sellerId: seller.id } }
        );
      }

      return res.status(200).json({
        success: true,
        message: 'Social auto-post settings updated successfully'
      });
    } catch (error) {
      console.error('Error updating social settings:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to update settings',
        error: error.message
      });
    }
  }

  /**
   * DELETE /api/seller/social/accounts/:accountId
   * Disconnect a social account
   */
  async disconnectAccount(req, res) {
    try {
      const userId = req.user.id;
      const { accountId } = req.params;

      const seller = await this.resolveSeller(userId);
      if (!seller) {
        return res.status(403).json({
          success: false,
          message: 'Seller profile required'
        });
      }

      const { SellerSocialAccount } = db;
      const account = await SellerSocialAccount.findOne({
        where: { id: accountId, sellerId: seller.id }
      });

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'Social account connection not found'
        });
      }

      // Call Zernio API to disconnect account from Zernio.com
      const targetZernioAccountId = account.accountId || account.zernioProfileId || accountId;
      if (targetZernioAccountId) {
        try {
          await zernioService.disconnectAccount(targetZernioAccountId);
        } catch (zernioErr) {
          console.warn('Non-blocking Zernio API account disconnect warning:', zernioErr.message);
        }
      }

      await account.destroy();

      return res.status(200).json({
        success: true,
        message: 'Social account disconnected successfully from Zernio and Marketplace'
      });
    } catch (error) {
      console.error('Error disconnecting social account:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to disconnect social account',
        error: error.message
      });
    }
  }

  /**
   * GET /api/seller/social/logs
   * Fetch social publication logs for seller dashboard
   */
  async getAutoPostLogs(req, res) {
    try {
      const userId = req.user.id;
      const { page = 1, limit = 20 } = req.query;
      const offset = (page - 1) * limit;

      const seller = await this.resolveSeller(userId);
      if (!seller) {
        return res.status(403).json({
          success: false,
          message: 'Seller profile required'
        });
      }

      const { SocialPostLog } = db;
      const { count, rows } = await SocialPostLog.findAndCountAll({
        where: { sellerId: seller.id },
        order: [['created_at', 'DESC']],
        limit: parseInt(limit),
        offset: parseInt(offset)
      });

      return res.status(200).json({
        success: true,
        data: {
          logs: rows,
          pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total: count,
            totalPages: Math.ceil(count / limit)
          }
        }
      });
    } catch (error) {
      console.error('Error fetching social post logs:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to retrieve social post logs',
        error: error.message
      });
    }
  }

  /**
   * POST /api/seller/social/webhooks/zernio
   * Handle incoming Zernio webhooks (Account Connected & Post Status Updates)
   */
  async handleZernioWebhook(req, res) {
    try {
      const payload = req.body || {};
      const { event, sellerId, zernioProfileId, platform, accountName, accountId, zernioPostId, status, error } = payload;

      console.log('📡 [Zernio Webhook Received]:', { event, sellerId, platform, zernioProfileId });

      const { SellerSocialAccount, SocialPostLog } = db;

      // Extract Zernio profile ID from various possible webhook payload structures
      const targetProfileId = zernioProfileId || payload.profileId || payload.profile_id || 
                              (typeof payload.account?.profileId === 'object' ? payload.account?.profileId?._id : payload.account?.profileId);
      
      let targetSellerId = sellerId || payload.seller_id;

      // If sellerId wasn't passed directly in webhook, lookup sellerId via existing zernioProfileId
      if (!targetSellerId && targetProfileId) {
        const existingAcc = await SellerSocialAccount.findOne({ where: { zernioProfileId: targetProfileId } });
        if (existingAcc) {
          targetSellerId = existingAcc.sellerId;
        }
      }

      // Event 1: Social Account Connected
      if (event === 'account.connected' || event === 'account_connected') {
        if (targetSellerId && targetProfileId) {
          await SellerSocialAccount.upsert({
            sellerId: targetSellerId,
            zernioProfileId: targetProfileId,
            platform: (platform || payload.account?.platform || 'facebook').toLowerCase(),
            accountName: accountName || payload.account?.displayName || payload.account?.username || `${platform || 'Social'} Account`,
            accountId: accountId || payload.account?._id || targetProfileId,
            isConnected: true,
            autoPostDefault: true
          });
          console.log(`✅ [Zernio Webhook] Social account connected for seller ${targetSellerId}: ${platform || 'social'}`);
        } else if (targetProfileId) {
          await SellerSocialAccount.update(
            { isConnected: true },
            { where: { zernioProfileId: targetProfileId } }
          );
          console.log(`✅ [Zernio Webhook] Social account connected for profile ${targetProfileId}`);
        } else {
          console.warn('⚠️ [Zernio Webhook] account.connected event skipped due to missing profileId/sellerId');
        }
      }

      // Event 2: Social Account Disconnected
      if (event === 'account.disconnected' || event === 'account_disconnected') {
        const profileIdToDisconnect = targetProfileId || accountId;
        if (profileIdToDisconnect) {
          await SellerSocialAccount.update(
            { isConnected: false },
            { where: { zernioProfileId: profileIdToDisconnect } }
          );
          console.log(`⚠️ [Zernio Webhook] Social account disconnected: ${profileIdToDisconnect}`);
        }
      }

      // Event 3: Post Status Updates
      const targetZernioPostId = zernioPostId || payload.postId || payload.post?.id || payload.post?._id;
      if (targetZernioPostId || (event && event.startsWith('post.'))) {
        const isSuccess = event === 'post.published' || event === 'post.platform.published' || event === 'post_published' || status === 'success' || status === 'published' || payload.platform?.status === 'published';
        
        if (targetZernioPostId) {
          const log = await SocialPostLog.findOne({ where: { zernioPostId: targetZernioPostId } });
          if (log) {
            await log.update({
              status: isSuccess ? 'success' : 'failed',
              errorMessage: isSuccess ? null : (error || 'Publication failed'),
              publishedAt: isSuccess ? new Date() : log.publishedAt
            });
            console.log(`✅ [Zernio Webhook] Updated log for post ${targetZernioPostId}: ${isSuccess ? 'success' : 'failed'}`);
          } else {
            console.log(`ℹ️ [Zernio Webhook] Log not found for post ID ${targetZernioPostId} (event: ${event})`);
          }
        }
      }

      return res.status(200).json({ success: true, message: 'Webhook processed' });
    } catch (error) {
      console.error('Zernio Webhook Error:', error);
      return res.status(500).json({ success: false, message: 'Webhook processing error', error: error.message });
    }
  }
}

const controller = new SellerSocialController();
module.exports = {
  getSocialSettings: controller.getSocialSettings.bind(controller),
  getConnectUrl: controller.getConnectUrl.bind(controller),
  updateSocialSettings: controller.updateSocialSettings.bind(controller),
  disconnectAccount: controller.disconnectAccount.bind(controller),
  getAutoPostLogs: controller.getAutoPostLogs.bind(controller),
  handleZernioWebhook: controller.handleZernioWebhook.bind(controller),
  handleOAuthCallback: controller.handleOAuthCallback.bind(controller)
};
