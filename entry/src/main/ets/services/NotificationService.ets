import { common } from '@kit.AbilityKit';
import { notificationManager } from '@kit.NotificationKit';
import { ReminderPayload } from '../core/SystemPayloads';

export type NotificationSyncStatus = 'published' | 'cancelled' | 'denied' | 'failed';

export interface NotificationSyncResult {
  authorized: boolean;
  status: NotificationSyncStatus;
}

export class NotificationService {
  private static permissionAttempted: boolean = false;

  private async isEnabled(): Promise<boolean> {
    try {
      return await notificationManager.isNotificationEnabled();
    } catch (error) {
      return false;
    }
  }

  private async ensureAuthorization(context: common.UIAbilityContext): Promise<boolean> {
    if (await this.isEnabled()) {
      return true;
    }
    if (NotificationService.permissionAttempted) {
      return false;
    }
    NotificationService.permissionAttempted = true;
    try {
      await notificationManager.requestEnableNotification(context);
    } catch (error) {
      return false;
    }
    return await this.isEnabled();
  }

  async sync(
    payload: ReminderPayload,
    context: common.UIAbilityContext
  ): Promise<NotificationSyncResult> {
    try {
      if (!payload.shouldNotify) {
        if (await this.isEnabled()) {
          try {
            await notificationManager.cancel(payload.notificationId);
          } catch (error) {
            // No active notification is a valid state.
          }
        }
        return { authorized: true, status: 'cancelled' };
      }

      const authorized = await this.ensureAuthorization(context);
      if (!authorized) {
        return { authorized: false, status: 'denied' };
      }
      await notificationManager.publish({
        id: payload.notificationId,
        content: {
          notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
          normal: {
            title: payload.title,
            text: payload.text,
            additionalText: 'Triage Agent'
          }
        }
      });
      return { authorized: true, status: 'published' };
    } catch (error) {
      return { authorized: false, status: 'failed' };
    }
  }
}
