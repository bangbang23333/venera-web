class DemoOnline extends ComicSource {
  key = 'demo_online';
  name = '演示在线源';
  version = '1.0.0';
  url = 'http://127.0.0.1:4321';

  search = {
    optionList: [{ label: '排序', type: 'select', options: ['最新', '最热'], default: '最新' }],
    load: async (keyword, options, page) => {
      const res = await Network.get('http://127.0.0.1:4321/api/search?q=' + encodeURIComponent(keyword) + '&page=' + page);
      const data = JSON.parse(res.body);
      return { comics: data.comics.map((c) => new Comic(c)), maxPage: data.maxPage };
    },
  };

  explore = [
    {
      title: '演示发现',
      type: 'singlePageWithMultiPart',
      load: async (page) => {
        const res = await Network.get('http://127.0.0.1:4321/api/explore?page=' + page);
        const data = JSON.parse(res.body);
        return data.parts.map((p) => ({ title: p.title, comics: p.comics.map((c) => new Comic(c)) }));
      },
    },
  ];

  comic = {
    loadInfo: async (id) => {
      const res = await Network.get('http://127.0.0.1:4321/api/comic?id=' + encodeURIComponent(id));
      const data = JSON.parse(res.body);
      return new ComicDetails({
        title: data.title,
        cover: data.cover,
        description: data.description,
        tags: { '作者': ['演示作者'], '状态': ['连载中'] },
        chapters: data.chapters,
      });
    },
    loadEp: async (comicId, epId) => {
      const res = await Network.get('http://127.0.0.1:4321/api/ep?cid=' + comicId + '&eid=' + (epId || ''));
      const data = JSON.parse(res.body);
      return { images: data.images };
    },
  };
}
