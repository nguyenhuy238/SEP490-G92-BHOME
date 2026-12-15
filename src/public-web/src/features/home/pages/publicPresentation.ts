import { useEffect } from 'react';

export function usePublicMeta(title: string, description: string, indexable = true) {
  useEffect(() => {
    document.title = `${title} | BHome`;
    const setMeta = (name: string, content: string) => {
      let meta = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = name;
        document.head.append(meta);
      }
      meta.content = content;
    };
    setMeta('description', description.slice(0, 160));
    setMeta('robots', indexable ? 'index, follow' : 'noindex, follow');
    const socialTitle = document.querySelector<HTMLMetaElement>('meta[property="og:title"]');
    const socialDescription = document.querySelector<HTMLMetaElement>(
      'meta[property="og:description"]',
    );
    if (socialTitle) socialTitle.content = document.title;
    if (socialDescription) socialDescription.content = description.slice(0, 160);
  }, [title, description, indexable]);
}

export const vacancyLabel = (value: string) =>
  ({
    Available: 'Còn trống',
    OnHold: 'Đang giữ chỗ',
    Occupied: 'Đã có người ở',
    Unavailable: 'Tạm ngừng cho thuê',
  })[value] ?? 'Chưa công bố tình trạng';

export function paginationLabel(type: string, page: number | null, selected: boolean) {
  if (type === 'page') return selected ? `Trang ${page} hiện tại` : `Đến trang ${page}`;
  return (
    { first: 'Trang đầu', last: 'Trang cuối', previous: 'Trang trước', next: 'Trang tiếp' }[type] ??
    'Các trang khác'
  );
}
