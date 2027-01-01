import { localize } from '@deriv-com/translations';
import { config } from '../constants/config';

// TODO: use-shared-functions - These functions are duplicates of trader ones, export and use these instead.
export const getContractTypeName = contract => {
    // A receipt may arrive before the first full contract update. CALL and PUT
    // each cover two products. Show the broker code until the distinction is known.
    const type = contract?.contract_type;
    if (!type) return localize('Unknown');
    const shortcode = typeof contract.shortcode === 'string' ? contract.shortcode.trim() : '';
    const suffix = shortcode.split('_').slice(-2)[0];
    if ((type === 'CALL' || type === 'PUT') && !suffix) return type;

    const { opposites } = config();
    let name = localize('Unknown');

    Object.keys(opposites).forEach(opposites_name => {
        const contract_type_objs = opposites[opposites_name];

        contract_type_objs.forEach(contract_type_obj => {
            const contract_type_names = Object.entries(contract_type_obj)[0]; // ['CALL', 'Rise']

            if (contract_type_names[0] === type) {
                // Extra check for CALL & PUT types to distinguish Rise/Fall & Higher/Lower.
                if (['CALL', 'PUT'].includes(contract_type_names[0])) {
                    const is_risefall = suffix === 'S0P';
                    const req_opposite_name = is_risefall ? 'CALLPUT' : 'HIGHERLOWER';

                    if (opposites_name !== req_opposite_name) {
                        return;
                    }
                }

                name = contract_type_names[1];
            }
        });
    });

    return name;
};
