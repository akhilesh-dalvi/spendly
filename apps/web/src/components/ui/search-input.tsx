import { Search } from "lucide-react";
import { useCallback } from "react";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
} from "@/components/ui/input-group";

interface SearchInputProps {
	onValueChange: (value: string) => void;
	placeholder: string;
	value: string;
}

export function SearchInput({
	onValueChange,
	placeholder,
	value,
}: SearchInputProps) {
	const change = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onValueChange(event.target.value),
		[onValueChange]
	);
	return (
		<InputGroup className="min-w-40 flex-1 border-0 bg-transparent shadow-none max-sm:basis-full sm:max-w-64 dark:bg-transparent">
			<InputGroupInput
				aria-label={placeholder}
				onChange={change}
				placeholder={placeholder}
				type="search"
				value={value}
			/>
			<InputGroupAddon>
				<Search aria-hidden="true" />
			</InputGroupAddon>
		</InputGroup>
	);
}
