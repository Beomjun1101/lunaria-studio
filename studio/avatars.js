// The public registry contains geometry and protected relative filenames.
// A URL, file name or model identifier from storage is never fetched directly.
function freeze(rig){
  for(const value of Object.values(rig))if(value&&typeof value==='object')freeze(value);
  return Object.freeze(rig);
}
export const avatars=freeze({
  lunaria:{id:'lunaria',index:0,name:'루나리아',moc:'parts/lunaria.moc3',grid:[44,40],
    eyes:{left:545,right:856,y:754},shoulder:306.5,shoulderY:812,handUnit:354,
    face:{nose:[701,867],mouth:[703,941],chin:[701,1075],browL:[536,674],browR:[866,674]},
    roots:{left:[275,660],right:[1120,660],backL:[290,580],backR:[1090,580],front:[700,320]},
    pins:[[1094,493],[1142,479]],ears:[[419,838],[976,838]],
    bodice:[[429,908],[675,908]],pendant:[552,927],waist:[552,1343],
    wristOrigin:77,arms:{left:[247,812],right:[860,812],elbow:[72,346],wrist:[57,690],palmScale:1},
    upper:410,lower:498,fall:1,torso:1,breath:1},
  maltese:{id:'maltese',index:1,name:'말티즈',moc:'parts/maltese.moc3',grid:[24,22],
    eyes:{left:537,right:867,y:676},shoulder:301,shoulderY:789,handUnit:368,
    face:{nose:[702,823],mouth:[702,929],chin:[702,1104],browL:[537,547],browR:[867,547]},
    roots:{left:[287,603],right:[1117,603],backL:[322,511],backR:[1082,511],front:[702,278],extension:[631,61]},
    pins:[[300,194],[1104,194]],ears:[[300,194],[1104,194]],tips:[[294,496],[1110,496]],
    bodice:[[422,892],[682,892]],pendant:[552,673],waist:[552,1308],
    wristOrigin:119,arms:{left:[251,789],right:[853,789],elbow:[61,337],wrist:[46,688],palmScale:.93},
    upper:398,lower:482,fall:.79,torso:.88,breath:.9}
});
export const avatarFor=id=>Object.hasOwn(avatars,id)?avatars[id]:avatars.lunaria;
