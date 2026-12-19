// UI availability is not broker authorization. Every purchase remains disabled
// until the execution layer validates the selected market and contract.
export const CONTRACT_FAMILIES = [
    {id:'matches',group:'Digits',label:'Matches / Differs',actions:['Matches','Differs'],digits:true,icon:'target',selectable:true},
    {id:'even',group:'Digits',label:'Even / Odd',actions:['Even','Odd'],digits:true,icon:'balance',selectable:true},
    {id:'over',group:'Digits',label:'Over / Under',actions:['Over','Under'],digits:true,icon:'vertical',selectable:true},
    {id:'rise',group:'Ups & Downs',label:'Rise / Fall',actions:['Rise','Fall'],digits:false,icon:'trend',selectable:true},
    {id:'higher',group:'Ups & Downs',label:'Higher / Lower',icon:'vertical',selectable:false},
    {id:'touch',group:'Touch',label:'Touch / No Touch',icon:'target',selectable:false},
    {id:'accumulators',group:'Other contract families',label:'Accumulators',icon:'layers',selectable:false},
    {id:'multipliers',group:'Other contract families',label:'Multipliers',icon:'multiply',selectable:false},
    {id:'turbos',group:'Other contract families',label:'Turbos',icon:'bolt',selectable:false},
];
export const contractFamily = id => CONTRACT_FAMILIES.find(item=>item.id===id&&item.selectable) || CONTRACT_FAMILIES[1];
export const searchContractFamilies = query => {
    const words=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return CONTRACT_FAMILIES.filter(item=>words.every(word=>(item.label+' '+item.group).toLowerCase().includes(word)));
};
