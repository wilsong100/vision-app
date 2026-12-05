import './globals.css';

export const metadata = { title: 'Ask My Camera' };
export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#000000' };

export default function Layout({ children }) {
  return <html lang="en-GB"><body>{children}</body></html>;
}
