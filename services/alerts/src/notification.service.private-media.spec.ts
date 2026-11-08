import { NotificationService } from './notification.service';

const identity = { version: 1, tenantId: 'tenant-a', alertId: 'alert-a', cameraId: 'camera-a' };
const jpeg = Buffer.from([255, 216, 255, 0]);
function fixture() {
  const sendMail = jest.fn(async (_message: unknown) => ({ messageId: 'smtp-result' }));
  const readNotificationMedia = jest.fn(async (input: { kind: string }) => input.kind === 'snapshot'
    ? { filename: 'alert-snapshot.jpg', content: jpeg, contentType: 'image/jpeg' }
    : { filename: 'alert-recording.mp4', content: Buffer.from('....ftyp'), contentType: 'video/mp4' });
  const service = Object.assign(Object.create(NotificationService.prototype), {
    mailer: { sendMail }, emailConfig: { from: 'alerts@example.invalid' }, snapshotFetchMaxBytes: 2 * 1024 * 1024,
    mediaUploads: { readNotificationMedia }, waConfig: { enabled: true, provider: 'meta' }, metaAttachImage: true,
    resolveConfigSecret: (key: string) => key === 'META_WHATSAPP_TOKEN' ? 'synthetic-meta-token' : '123456',
  }) as NotificationService;
  return { service, sendMail, readNotificationMedia };
}

describe('Alerts private bytes to existing provider ports', () => {
  it('passes current snapshot and clip bytes to SMTP without forwarding owner coordinates or identity', async () => {
    const f = fixture(), adapter = Reflect.get(f.service, 'createEmailAdapter').call(f.service);
    await adapter.send({ to: 'recipient@example.invalid', subject: 'Alert', ownerMedia: identity });
    expect(f.sendMail).toHaveBeenCalledWith(expect.objectContaining({ attachments: [
      { filename: 'alert-snapshot.jpg', content: jpeg, contentType: 'image/jpeg' },
      { filename: 'alert-recording.mp4', content: Buffer.from('....ftyp'), contentType: 'video/mp4' },
    ] }));
    expect(f.readNotificationMedia).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', alertId: 'alert-a', cameraId: 'camera-a', kind: 'snapshot' }));
    expect(JSON.stringify(f.sendMail.mock.calls)).not.toMatch(/tenant-a|camera-a|ownerMedia|objectKey|bindingId|snapshotUrl/);
  });

  it('blocks provider calls when the current owner denies private media purpose or quiesce authority', async () => {
    const f = fixture(); f.readNotificationMedia.mockRejectedValueOnce(new Error('quiescing'));
    await expect(Reflect.get(f.service, 'createEmailAdapter').call(f.service).send({ to: 'recipient@example.invalid', ownerMedia: identity })).rejects.toThrow('Private alert media unavailable');
    expect(f.sendMail).not.toHaveBeenCalled();
  });

  it('rejects attempts to carry caller-selected storage coordinates in the identity-only queue marker', async () => {
    const f = fixture();
    await expect(Reflect.get(f.service, 'createEmailAdapter').call(f.service).send({ to: 'recipient@example.invalid', ownerMedia: { ...identity, objectKey: 'foreign-object' } })).rejects.toThrow('identity unavailable');
    expect(f.readNotificationMedia).not.toHaveBeenCalled(); expect(f.sendMail).not.toHaveBeenCalled();
  });

  it('preserves legacy queued GCS attachment bytes when the retained snapshot has no structured provider ref', async () => {
    const f = fixture(); f.readNotificationMedia.mockResolvedValue(null as never);
    await Reflect.get(f.service, 'createEmailAdapter').call(f.service).send({ to: 'recipient@example.invalid', ownerMedia: identity,
      attachments: [{ filename: 'legacy.jpg', contentBase64: jpeg.toString('base64'), contentType: 'image/jpeg' }] });
    expect(f.sendMail).toHaveBeenCalledWith(expect.objectContaining({ attachments: [{ filename: 'legacy.jpg', content: jpeg, contentType: 'image/jpeg' }] }));
  });

  it('uploads private JPEG bytes to the existing Meta media port and sends its returned media ID', async () => {
    const f = fixture(), post = jest.fn(async (_phone: string, _token: string, endpoint: string, _body: unknown) => endpoint === 'media' ? { id: 'opaque-media-id' } : { messages: [{ id: 'opaque-message-id' }] });
    Reflect.set(f.service, 'postMetaWhatsapp', post);
    await expect(Reflect.get(f.service, 'createMetaWhatsappAdapter').call(f.service).send({ destination: '12345678901', ownerMedia: identity,
      eventType: 'Alert', cameraName: 'Camera', location: 'Site', siteName: 'Site', timestamp: 'Today' })).resolves.toEqual({ providerMessageId: 'opaque-message-id' });
    expect(f.readNotificationMedia).toHaveBeenCalledWith(expect.objectContaining({ kind: 'snapshot', maxBytes: 5 * 1024 * 1024, jpegOnly: true }));
    expect(post.mock.calls[0][3]).toBeInstanceOf(FormData);
    expect(post.mock.calls[1][3]).toMatchObject({ template: { components: expect.arrayContaining([{ type: 'header', parameters: [{ type: 'image', image: { id: 'opaque-media-id' } }] }]) } });
    expect(JSON.stringify(post.mock.calls[1][3])).not.toMatch(/tenant-a|camera-a|objectKey|bindingId|snapshotUrl|ownerMedia/);
  });

  it('does not replace unavailable structured provider bytes with an arbitrary legacy URL', async () => {
    const f = fixture(); f.readNotificationMedia.mockResolvedValue(undefined as never);
    const legacy = jest.fn(); Reflect.set(f.service, 'fetchSnapshotAttachment', legacy);
    const post = jest.fn(); Reflect.set(f.service, 'postMetaWhatsapp', post);
    await expect(Reflect.get(f.service, 'createMetaWhatsappAdapter').call(f.service).send({ destination: '12345678901', ownerMedia: identity,
      snapshotUrl: 'https://foreign.invalid/picture.jpg' })).rejects.toThrow('JPEG snapshot');
    expect(legacy).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
  });
});
