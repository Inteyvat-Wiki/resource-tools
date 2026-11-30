// Compile-only consumer: tsc --strict --noEmit --target es2022 --module node16 test/extraction-types.ts
import {extractResources, extractRawResources, extractLuaResources, extractMeshResources, extractSpriteResources,
    createResourceIndex, type ObjectReference, type ResourceInventory} from '../index';

const entry = {Name:'UI_Test', Type:'Sprite', PathID:'-9223372036854775808', Source:'/input/block'};
const image = {studio:'/studio', game:'GI', output:'/new', entries:[entry]};
const exact = {...image, entries:[{...entry, Offset:0}]};
extractResources(image);
// @ts-expect-error Image XML cannot request a type tree.
extractResources({...image, includeTypeTree:true});
extractRawResources({...exact, format:'serialized', includeTypeTree:true});
extractRawResources({...exact, format:'payload', includeTypeTree:false});
// @ts-expect-error Payload does not have a type tree.
extractRawResources({...exact, format:'payload', includeTypeTree:true});
// @ts-expect-error Serialized objects need Offset.
extractRawResources({...image, format:'serialized'});
// @ts-expect-error Payload extraction also needs Offset.
extractRawResources({...image, format:'payload'});
// Check each signature separately: a union of functions would test only their intersection.
// @ts-expect-error Lua needs Offset.
extractLuaResources(image);
// @ts-expect-error Mesh needs Offset.
extractMeshResources(image);
// @ts-expect-error Sprite-object extraction (unlike image conversion) needs Offset.
extractSpriteResources(image);
// @ts-expect-error Lua cannot request a type tree.
extractLuaResources({...exact, includeTypeTree:true});
// @ts-expect-error Mesh cannot request a type tree.
extractMeshResources({...exact, includeTypeTree:true});
// @ts-expect-error Sprite geometry cannot request a type tree.
extractSpriteResources({...exact, includeTypeTree:true});

declare const inventory: ResourceInventory, ptr: ObjectReference;
const resolved = createResourceIndex(inventory).resolve(ptr);
if (resolved.status === 'resolved') {
    const report = extractRawResources({...exact, entries:[resolved.entry], format:'serialized'});
    const offset: number = report.entries[0].Offset;
}
