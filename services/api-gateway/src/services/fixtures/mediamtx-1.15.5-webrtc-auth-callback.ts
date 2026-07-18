export const mediamtx1155WebrtcAuthContract = {
  image: 'bluenviron/mediamtx:1.15.5',
  sourceCommit: 'f1e3b373',
  sourceFile: 'internal/servers/webrtc/session.go',
  callbackIdSource: 'PathAccessRequest receives ID from s.uuid',
  controlApiIdSource: 'APIReaderDescribe and apiItem expose the same s.uuid',
  callback: {
    user: 'jwt',
    password: '__SIGNED_READ_TICKET__',
    ip: '203.0.113.10',
    action: 'read',
    path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
    protocol: 'webrtc',
    id: 'fa4e2eb7-5963-4b8c-9ca8-c36df5ee25e7',
    query: '',
  },
} as const;
