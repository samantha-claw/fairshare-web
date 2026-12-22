// @vitest-environment jsdom
// #465: the create-group form's name and description fields have visible labels and neither was
// associated with its field, so both were named by their placeholders - `e.g. "Europe Trip 2025"` and
// `What is this group for?`. Each case below asks for the field by the label text and asserts the
// association; dropping htmlFor from either label makes that query fail.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const state = {
    name: "",
    setName: vi.fn(),
    description: "",
    setDescription: vi.fn(),
    currency: "USD",
    setCurrency: vi.fn(),
    currencies: [{ code: "USD", label: "US Dollar", symbol: "$", flag: "🇺🇸" }],
    selectedCurrency: { code: "USD", label: "US Dollar", symbol: "$", flag: "🇺🇸" },
    friends: [],
    filteredFriends: [],
    friendSearch: "",
    setFriendSearch: vi.fn(),
    selectedFriendIds: new Set<string>(),
    toggleFriend: vi.fn(),
    selectAllFriends: vi.fn(),
    deselectAllFriends: vi.fn(),
    errors: {},
    saving: false,
    loading: false,
    handleSubmit: vi.fn(),
    handleCancel: vi.fn(),
};

vi.mock("@/hooks/use-create-group", () => ({ useCreateGroup: () => state }));
vi.mock("next-intl", () => ({
    useTranslations: () => (key: string) => key,
    useLocale: () => "en",
}));

import CreateGroupPage from "@/app/[locale]/dashboard/groups/new/page";

beforeEach(() => {});
afterEach(cleanup);

describe("#465 the create-group fields are named by their labels", () => {
    it("names the group name field from its label", () => {
        render(<CreateGroupPage />);

        const field = screen.getByLabelText(/groups\.groupNameLabel/) as HTMLInputElement;
        expect(field.id).toBe("group-name");
        expect(field.labels?.length).toBe(1);
        expect(field.placeholder).toBe("groups.groupNamePlaceholder");
    });

    it("names the description field from its label", () => {
        render(<CreateGroupPage />);

        const field = screen.getByLabelText(/groups\.descriptionLabel/) as HTMLTextAreaElement;
        expect(field.id).toBe("group-description");
        expect(field.labels?.length).toBe(1);
        expect(field.placeholder).toBe("groups.descriptionPlaceholder");
    });
});
