// Exact baseline append script for mixed-version Cloud regression. Never used by runtime.
export const LEGACY_MEASUREMENT_APPEND_WITH_RETENTION = `
if #ARGV~=15 or #ARGV[2]<2 or #ARGV[2]>63 or not string.match(ARGV[2],'^[a-z0-9][a-z0-9%-]*$') then
  return {0,'measurement_transport_bounds_violation'}
end
local incomingBytes=0; local incomingTenants=0; local seen={}
local allowed={tenant_id=true,publisher_id=true,publisher_generation=true,source_stream=true,source_message_id=true,payload=true}
for i=4,#ARGV,2 do
  if not allowed[ARGV[i]] or seen[ARGV[i]] then return {0,'measurement_transport_bounds_violation'} end
  seen[ARGV[i]]=true
  incomingBytes=incomingBytes+#ARGV[i]+#ARGV[i+1]
  if ARGV[i]=='tenant_id' then
    incomingTenants=incomingTenants+1
    if ARGV[i+1]~=ARGV[2] then return {0,'measurement_trusted_metadata_unavailable'} end
  end
end
if incomingTenants~=1 or incomingBytes>tonumber(ARGV[3]) then return {0,'measurement_transport_bounds_violation'} end
local function less(a,b)
  local am,as=string.match(a,'^(%d+)%-(%d+)$'); local bm,bs=string.match(b,'^(%d+)%-(%d+)$')
  if not am or not bm then return nil end
  if #am~=#bm then return #am<#bm end
  if am~=bm then return am<bm end
  if #as~=#bs then return #as<#bs end
  return as<bs
end
local groups=redis.call('XINFO','GROUPS',KEYS[1])
if #groups~=1 then return {0,'measurement_required_reader_set_changed'} end
local name=nil; local last=nil
for i=1,#groups[1],2 do
  if groups[1][i]=='name' then name=groups[1][i+1] end
  if groups[1][i]=='last-delivered-id' then last=groups[1][i+1] end
end
if name~=ARGV[1] or not last or less(last,last)==nil then return {0,'measurement_required_reader_set_changed'} end
local size=redis.call('XLEN',KEYS[1])
if size>128 then return {0,'measurement_backlog_bounds_violation'} end
local rows=redis.call('XRANGE',KEYS[1],'-','+','COUNT',128)
local tenants={}; local ids={}
for _,row in ipairs(rows) do
  local tenant=nil; local copies=0; local bytes=0
  if #row[2]~=12 then return {0,'measurement_trusted_metadata_unavailable'} end
  for i=1,#row[2],2 do
    bytes=bytes+#row[2][i]+#row[2][i+1]
    if bytes>tonumber(ARGV[3]) then return {0,'measurement_trusted_metadata_unavailable'} end
    if row[2][i]=='tenant_id' then tenant=row[2][i+1]; copies=copies+1 end
  end
  if bytes>tonumber(ARGV[3]) or copies~=1 or not tenant or #tenant<2 or #tenant>63 or not string.match(tenant,'^[a-z0-9][a-z0-9%-]*$') then
    return {0,'measurement_trusted_metadata_unavailable'}
  end
  tenants[row[1]]=tenant; ids[row[1]]=true
end
local pending=redis.call('XPENDING',KEYS[1],ARGV[1])
if pending[1]>128 then return {0,'measurement_backlog_bounds_violation'} end
local boundary=last
if pending[1]>0 then
  boundary=pending[2]
  local entries=redis.call('XPENDING',KEYS[1],ARGV[1],'-','+',128)
  if #entries~=pending[1] then return {0,'measurement_pending_payload_missing'} end
  for _,entry in ipairs(entries) do if not ids[entry[1]] then return {0,'measurement_pending_payload_missing'} end end
end
if not boundary or less(boundary,boundary)==nil then return {0,'measurement_reader_boundary_unavailable'} end
local retained=0; local tenantCount=0
for _,row in ipairs(rows) do
  if not less(row[1],boundary) then
    retained=retained+1
    if tenants[row[1]]==ARGV[2] then tenantCount=tenantCount+1 end
  end
end
if retained>=128 or tenantCount>=32 then return {0,'measurement_backlog_quota_exceeded'} end
redis.call('XTRIM',KEYS[1],'MINID','=',boundary)
local fields={}; for i=4,#ARGV do fields[#fields+1]=ARGV[i] end
return {1,redis.call('XADD',KEYS[1],'*',unpack(fields))}
`;
