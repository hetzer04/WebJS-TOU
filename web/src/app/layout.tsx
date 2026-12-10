import type { Metadata } from 'next';
import './globals.css';
import { AppShell } from '@/components/AppShell';

export const metadata: Metadata = {
  title: 'StudyTrack — Учет учебных заданий и результатов',
  description: 'Учебная система курсов, заданий, версий работ и оценивания (ТЗ №06)',
};

// Server Component Layout: общая оболочка документа и метаданных (раздел 8.7 ТЗ)
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ru">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
