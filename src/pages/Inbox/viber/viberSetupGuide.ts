import { VIBER_INGEST_URL } from '@/services/viberApi';

export const VIBER_BODY_TEMPLATE = 'title: {not_title}\ntext: {notification}';
export const VIBER_KEY_HEADER = 'x-viber-key';
export const KEY_PLACEHOLDER = '(the key shown once after pressing Connect a phone)';

export interface GuideStep { title: string; points: string[]; details?: boolean }
export interface GuideDetail { label: string; value: string; secret?: boolean }

export const guideDetails = (key: string | null): GuideDetail[] => [
  { label: 'URL', value: VIBER_INGEST_URL },
  { label: 'Method', value: 'POST' },
  { label: 'Header Name', value: VIBER_KEY_HEADER },
  { label: 'Header Value', value: key ?? KEY_PLACEHOLDER, secret: true },
  { label: 'Content Type', value: 'text/plain' },
  { label: 'Content Body', value: VIBER_BODY_TEMPLATE },
];

export const GUIDE_STEPS: GuideStep[] = [
  {
    title: 'Before you start',
    points: [
      'You need the Android phone that has Viber signed in, and about 10 minutes.',
      'Press Connect a phone in this window first. It shows a key once; copy it before closing or reloading the page.',
    ],
  },
  {
    title: 'Let Viber show message text',
    points: [
      'In Viber open More → Settings → Notifications and turn on Show message preview. Without it every message arrives as "New message".',
      'In Android Settings → Apps → Viber → Notifications, make sure notifications are allowed.',
      'Chats you mute in Viber are never forwarded.',
    ],
  },
  {
    title: 'Install MacroDroid',
    points: [
      'Install MacroDroid from Google Play and open it. The free version is enough.',
      'Give it Notification access when asked (Android Settings → Notifications → Notification access → MacroDroid on).',
      'Android Settings → Apps → MacroDroid → Battery → Unrestricted. On Xiaomi, Huawei or Samsung also allow Autostart / add it to Never sleeping apps, or the phone stops forwarding after a while.',
    ],
  },
  {
    title: 'Create the macro',
    points: [
      'In MacroDroid tap Macros → + (Add macro) and name it "Viber to Inbox".',
    ],
  },
  {
    title: 'Trigger 1: a Viber notification',
    points: [
      'Under Triggers tap +, search "Notification" and pick Notification Received.',
      'Select application: tick Viber only. Content: Any content. Turn on Ignore ongoing notifications if offered.',
    ],
  },
  {
    title: 'Trigger 2: an hourly check-in',
    points: [
      'Under Triggers tap + again, search "Regular Interval" and set it to every 1 hour.',
      'This lets the Inbox tell you when the phone has stopped forwarding.',
    ],
  },
  {
    title: 'Action: send it to the Inbox',
    points: [
      'Under Actions tap +, search "HTTP Request" and pick it.',
      'Request method POST and paste the URL below.',
      'In Content Body choose content type text/plain and paste the body below.',
      'In Headers add one header with the name and the key below.',
      'If your MacroDroid names the two fields differently, replace {not_title} and {notification} with Notification Title and Notification Text from the "…" (magic text) button.',
    ],
    details: true,
  },
  {
    title: 'Save and test',
    points: [
      'Leave Constraints empty, tap the tick to save, and make sure the macro is switched on.',
      'Open the macro menu and choose Test Actions. Within a few seconds this window shows the phone as Connected.',
      'Ask someone to send you a Viber message. It appears in Inbox → Viber.',
      'Delete any note or message holding the key once the phone is connected: anyone with the key can post messages here.',
    ],
  },
  {
    title: 'If something is wrong',
    points: [
      'Still "Waiting for the Phone" after Test Actions: check the URL, the header name and the key for typos or extra spaces.',
      '"Gone Quiet": the phone stopped forwarding. Check MacroDroid is still on and its battery setting is Unrestricted.',
      'Lost the key: press the bin next to the phone above, then Connect a phone again and use the new key.',
      'Photos, stickers and your own replies do not arrive; only the notification text does.',
    ],
  },
];

export function guideAsText(key: string | null): string {
  const lines = ['Viber → Inbox: phone setup', ''];
  GUIDE_STEPS.forEach((s, i) => {
    lines.push(`${i + 1}. ${s.title}`, ...s.points.map((p) => `   - ${p}`));
    if (s.details) {
      for (const d of guideDetails(key)) {
        lines.push(d.value.includes('\n') ? `   ${d.label} (copy exactly):\n${d.value}` : `   ${d.label}: ${d.value}`);
      }
    }
    lines.push('');
  });
  return lines.join('\n').trimEnd();
}
