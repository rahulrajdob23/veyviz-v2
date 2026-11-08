import type {AlertTypeEntity} from '../models/alert-type.model';
import {eligibleCatalogEvent,selectUniqueCatalogType,typeSemanticRevision} from './alert-type-catalog-selection';

describe('generic event catalog selection',()=>{
  const context={cameraId:'camera-a',siteId:'site-a'},row={tenantId:'tenant',id:'type-a',key:'custom-a',label:'Original',category:'operational',enabled:true} as AlertTypeEntity;
  it('keeps semantic revision across presentation renames, but not policy changes',()=>{
    expect(typeSemanticRevision({...row,label:'Renamed',description:'new'})).toBe(typeSemanticRevision(row));
    expect(typeSemanticRevision({...row,policyOwner:'other'})).not.toBe(typeSemanticRevision(row));
    expect(typeSemanticRevision({...row,enabled:false})).not.toBe(typeSemanticRevision(row));
  });
  it('requires one valid scoped best row for the canonical camera and site',()=>{
    const scoped={...row,id:'scoped',scope:{siteIds:['site-a'],cameraIds:['camera-a']}};
    expect(selectUniqueCatalogType([row,scoped],'tenant','custom-a',context)).toBe(scoped);
    expect(selectUniqueCatalogType([scoped,{...scoped,id:'tie'}],'tenant','custom-a',context)).toBeNull();
    expect(selectUniqueCatalogType([scoped],'tenant','custom-a',{cameraId:'other',siteId:'site-a'})).toBeNull();
    expect(selectUniqueCatalogType([scoped],'tenant','custom-a',{cameraId:'camera-a',siteId:'other'})).toBeNull();
    expect(selectUniqueCatalogType([{...row,scope:{unknown:['camera-a']} as never}],'tenant','custom-a',context)).toBeNull();
    expect(selectUniqueCatalogType([{...row,tenantId:'foreign'}],'tenant','custom-a',context)).toBeNull();
    expect(selectUniqueCatalogType([{...row,enabled:false}],'tenant','custom-a',context)).toBeNull();
    const foreignCamera={...row,id:'foreign-camera',scope:{cameraIds:['camera-b'],zoneIds:['zone-b']}};
    const foreignSite={...row,id:'foreign-site',scope:{siteIds:['site-b'],zoneIds:['zone-b']}};
    expect(selectUniqueCatalogType([row,foreignCamera,foreignSite],'tenant','custom-a',context)).toBe(row);
    expect(selectUniqueCatalogType([row,{...row,id:'zone',scope:{zoneIds:['zone-a']}}],'tenant','custom-a',context)).toBeNull();
  });
  it('only admits ordinary camera-authorized external events',()=>{
    const base={source:'external',cameraAdmitted:true,canonical:false,health:false,type:'custom',payload:{}};
    expect(eligibleCatalogEvent(base)).toBe(true);
    expect(eligibleCatalogEvent({...base,payload:{aiRule:{alertTypeKey:'custom'}}})).toBe(true);
    for(const variant of [{source:undefined},{cameraAdmitted:false},{canonical:true},{health:true},{watchlistId:'person'},
      {type:'watchlist_match'},{payload:{watchlistHit:true}},{payload:{measurementRuleCounts:[]}},{payload:{testReplay:true}}])
      expect(eligibleCatalogEvent({...base,...variant})).toBe(false);
  });
});
