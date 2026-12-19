import globalStore from "../../stores/global.store";

export default function () {
  return (
    <div>
      Searching for...
      {globalStore.search}
    </div>
  );
}
