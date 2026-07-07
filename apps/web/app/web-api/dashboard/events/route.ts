import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json(
    {
      error: 'Dashboard SSE endpoint is disabled. Use websocket ticket flow on /ws/alerts.',
    },
    { status: 410 },
  );
}



