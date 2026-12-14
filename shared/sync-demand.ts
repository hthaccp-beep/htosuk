export function syncDemand(location:string){
 const [path,search='']=location.split('?'),tab=new URLSearchParams(search).get('tab')||'users';
 const all=path==='*',overview=path==='/overview',settings=path==='/settings',approvals=path==='/catalogue-prices'||settings&&tab==='approvals';
 const catalogue=settings&&['products','categories','suppliers','approvals','system','import'].includes(tab);
 return {
  users:all||settings&&['users','system','import'].includes(tab),
  roles:all||settings&&['users','roles','system','import'].includes(tab),
  departments:all||settings&&['users','suppliers','system','import','branches','departments'].includes(tab),
  // Product editing subscribes to the explicitly selected supplier only.
  // Category integrity/reassignment still needs its complete reference set.
  // Supplier deletion requests its complete integrity check on demand.
  // Order pages load one supplier's products only when an order is opened (useOrderDataRequest).
  // Categories and Price approvals no longer load the whole catalogue (10 Dec 2026): deleting a category, proposing a price
  // or reading a supplier document loads just that supplier's products when needed.
  products:all,
  // The Overview lives at /overview. The home page (/) is only the workspace picker and needs none of this.
  productExists:overview,
  categories:all||catalogue||approvals||['/new-order','/checklists'].includes(path),
  email:all||settings&&['email','services'].includes(tab),
  priceSettings:all||approvals||settings&&tab==='prices'||path==='/checks'||path==='/orders',
  priceNotices:all||approvals||overview,
  priceNoticesPendingOnly:!all&&!approvals&&overview,
  priceHistory:all||approvals,
  newItems:all||approvals,
  // The Overview asks the server for counts and the latest orders (10 Dec 2026), so it no longer loads the order list.
  orders:all||['/orders','/deliveries','/checks','/reports'].includes(path),
 };
}
