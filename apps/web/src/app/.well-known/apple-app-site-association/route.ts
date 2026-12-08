import { NextResponse } from 'next/server';

const AASA_PAYLOAD = {
  applinks: {
    details: [
      {
        appIDs: ['6TRKJ78MQH.com.souqone.app'],
        components: [
          {
            '/': '/s/*',
            comment: 'Shared listing and profile links',
          },
        ],
      },
    ],
  },
} as const;

export async function GET() {
  return NextResponse.json(AASA_PAYLOAD, {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
