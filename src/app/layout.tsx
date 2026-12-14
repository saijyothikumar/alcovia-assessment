import { Suspense } from 'react';
import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { NavigationProgress } from '@/components/ui/NavigationProgress';
import { ORG_NAME } from '@/lib/brand';
import './globals.css';

export const metadata: Metadata = {
  title: `${ORG_NAME} Cohort Engine`,
  description: 'Student onboarding and engagement operations platform',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-screen antialiased">
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
